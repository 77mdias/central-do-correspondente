# Modelo de dados

Central do Correspondente · versão 0.1 · 13/11/2026

Postgres 18 (local em container; produção no Supabase, só como hospedagem). Migrations em `db/migrations` (dbmate). Nomes em português, `snake_case`, exceto as tabelas do Better Auth (nomes padrão dele). Dinheiro em centavos, `bigint` com sufixo `_centavos` (D-34), percentuais em `numeric(6,3)`, datas de negócio em `date`, momentos em `timestamptz`. Todo id é `uuid` (exceto onde indicado).

## 1. Diagrama

```mermaid
erDiagram
    contas ||--o{ membros : tem
    user ||--o{ membros : participa
    contas ||--o{ convites : envia
    contas ||--|| contas_config : "só gestor"
    contas ||--o{ corretores : cadastra
    corretores ||--o| membros : "acesso do corretor"
    contas ||--o{ clientes : tem
    corretores ||--o{ clientes : indica
    clientes ||--o| clientes_remuneracao : "só gestor"
    clientes ||--o{ documentos : checklist
    clientes ||--o{ arquivos : anexos
    clientes ||--o{ historico : registra
    contas ||--o{ historico_percentual : "só gestor"
    contas ||--o{ auditoria : registra
    user ||--o{ push_inscricoes : aparelhos
```

## 2. Tipos

```sql
create type perfil as enum ('gestor', 'funcionaria', 'corretor');
create type plano as enum ('simples', 'com_corretores');
create type status_membro as enum ('ativo', 'desativado');  -- convite pendente é uma linha em convites
create type status_assinatura as enum ('pendente', 'ativa', 'em_atraso', 'suspensa', 'cancelada');
create type modalidade as enum ('mcmv', 'sbpe', 'pro_cotista', 'outra');
create type etapa as enum (
  'cadastro', 'documentacao_pendente', 'analise_credito', 'credito_aprovado',
  'avaliacao_imovel', 'conformidade', 'assinatura_contrato',
  'registro_cartorio', 'concluido', 'reprovado_cancelado'
);
create type tipo_historico as enum ('nota', 'etapa', 'cobranca', 'documento', 'contrato', 'sistema');
create type acao_auditoria as enum ('ver', 'criar', 'alterar', 'excluir', 'baixar', 'exportar');
```

## 3. Tabelas

### contas
| Campo | Tipo | Nota |
|---|---|---|
| id | uuid pk | |
| nome_escritorio | text not null | |
| documento_titular | text not null | CPF (11 dígitos) ou CNPJ, inclusive o alfanumérico da IN RFB 2.229/2024 (12 caracteres 0-9/A-Z + 2 dígitos), sem pontuação; pedido no cadastro; o Asaas exige |
| plano | plano not null | `simples` ou `com_corretores` (preço em `PLANOS`, `src/regras/planos.ts`). Muda só por `trocar_plano` e `definir_cortesia` |
| status_assinatura | status_assinatura | default `pendente`; muda só por `aplicar_situacao_assinatura` |
| ativa_ate | date | cortesia; muda só por `definir_cortesia` (painel do sistema e `conta:liberar`) |
| vencimento_em_aberto | date | fatura vencida mais antiga, lida do Asaas; muda só por `aplicar_situacao_assinatura` |
| asaas_customer_id | text | índice único parcial (`where … is not null`); muda só por `aplicar_assinatura_asaas` |
| asaas_subscription_id | text | idem; é por ele que o webhook e a reconciliação acham a conta |
| acesso_ate | date | fim do período pago com cancelamento agendado (fase 4) |
| cancelamento_pedido_em | timestamptz | preenchido = cancelamento agendado (ou desistência, com `acesso_ate` nulo) |
| ultima_conferencia_em | timestamptz | "Já paguei": no máximo 1 conferência a cada 30 s |
| ultimo_lembrete_em | date | lembrete diário: no máximo 1 por dia |
| ultimo_dia_ativo | date | telemetria: primeiro uso de escrita do dia (fuso de Brasília) |
| exclusao_aviso_em | date | M-10: dia em que saiu o e-mail "seus dados serão excluídos em 7 dias"; muda só por `marcar_aviso_exclusao` e é limpo ao voltar a assinar |
| assinatura_criada_em | timestamptz | primeira assinatura no Asaas (`aplicar_assinatura_asaas`); vai para `contas_encerradas` |
| importado_prototipo_em | timestamptz | impede importar duas vezes |
| prototipo_origem | text unique | cópia do protótipo importada (D-40): a mesma cópia não entra em duas contas |
| criado_em | timestamptz default now() | |

Grants (fase 4):
- `app_user` lê só `id`, `nome_escritorio`, `plano`, `status_assinatura`, `ativa_ate`, `vencimento_em_aberto`, `acesso_ate` e `cancelamento_pedido_em` (grant de coluna; `select *` em `contas` é recusado). `documento_titular` e `asaas_*` ficam fora do alcance de todos os perfis; a tela Assinatura recebe o documento mascarado pela rota do gestor. Grava só `nome_escritorio` (gestor, conta ativa).
- `app_system` insere (cadastro) e lê, mas só faz update em `ultima_conferencia_em`, `ultimo_lembrete_em` e `ultimo_dia_ativo`. Plano, status, cortesia, vencimento, cancelamento e ids do Asaas mudam só pelas funções da cobrança (§4).

### contas_config (só gestor)
| Campo | Tipo | Nota |
|---|---|---|
| conta_id | uuid pk → contas | |
| percentual_atual | numeric(6,3) not null default 0 | 0 a 100 |

Separada de `contas` para que `contas` seja legível por todo membro ativo sem expor receita.

### user (Better Auth)
Tabela de usuário do Better Auth 1.7.16 (nome padrão, colunas em camelCase), junto com `session`, `account`, `verification` e `rateLimit`, todas geradas pela CLI do Better Auth e versionadas como migration. Acesso só por `app_system`. Campos extras (`input: false`, gravados só pelo nosso código):
| Campo | Tipo | Nota |
|---|---|---|
| id | uuid pk | |
| name, email, emailVerified, … | | padrão do Better Auth |
| termosVersao | text | versão aceita (`rascunho-1` na fase 1) |
| termosAceitosEm | timestamptz | |
| adminSistema | boolean default false | painel do sistema |
| twoFactorEnabled | boolean default false | segundo fator cadastrado (plugin `twoFactor`, M-8); só o administrador usa |

**twoFactor** (M-8, plugin do Better Auth): `id`, `userId` → "user" (cascade), `secret` e `backupCodes` (cifrados com o `BETTER_AUTH_SECRET`), `verified`, `failedVerificationCount`, `lockedUntil`. Só `app_system`; RLS ligada sem política, nenhum grant ao `app_user`.

### membros
| Campo | Tipo | Nota |
|---|---|---|
| id | uuid pk | |
| conta_id | uuid → contas | |
| usuario_id | uuid → "user" | |
| perfil | perfil | |
| corretor_id | uuid → corretores null | obrigatório se perfil = corretor |
| status | status_membro default 'ativo' | |
| lembrete_email | boolean not null default true | lembrete diário por e-mail; muda só por `definir_lembrete_email`, na linha de quem está logado |
| convidado_por | uuid → "user" | |
| criado_em | timestamptz | |

Restrições:
- `unique (conta_id, usuario_id)`
- índice único parcial `(conta_id) where perfil = 'gestor' and status = 'ativo'`
- idem para `'funcionaria'`
- `check (perfil <> 'corretor' or corretor_id is not null)`
- gatilho `tg_limite_plano`: em conta `simples`, só aceita o perfil `gestor` (RN-18)

### convites
| Campo | Tipo | Nota |
|---|---|---|
| id | uuid pk | |
| conta_id | uuid → contas | |
| email | text | sempre em minúsculas (`check (email = lower(email))`) |
| perfil | perfil | `funcionaria` ou `corretor` (`check (perfil <> 'gestor')`) |
| corretor_id | uuid → corretores null | obrigatório se perfil = corretor |
| token_hash | text unique not null | sha-256 do token do link; o token não fica no banco |
| expira_em | timestamptz | 7 dias após criar ou reenviar |
| aceito_em | timestamptz | |
| revogado_em | timestamptz | |
| convidado_por | uuid → "user" | |
| criado_em | timestamptz | |

Gatilho `tg_limite_convite` (RN-18): em conta `simples` recusa qualquer convite; convite de funcionária é recusado se já houver funcionária ativa ou convite de funcionária aberto. Aceite pela função `aceitar_convite(token_hash, usuario_id)` (só `app_system`), que confere validade e e-mail e cria (ou reativa) o membro.

### corretores
| Campo | Tipo |
|---|---|
| id | uuid pk |
| conta_id | uuid → contas |
| nome | text not null |
| imobiliaria | text |
| whatsapp | text (só dígitos) |
| creci | text |
| email | text |
| criado_em, atualizado_em | timestamptz |

### clientes
| Campo | Tipo | Nota |
|---|---|---|
| id | uuid pk | |
| conta_id | uuid → contas | |
| corretor_id | uuid → corretores null | null = cliente direto |
| nome | text not null | |
| cpf | text | 11 dígitos, validado |
| whatsapp | text | só dígitos, validado |
| email | text | validado |
| modalidade | modalidade | |
| etapa | etapa | default `documentacao_pendente` (RF-11) |
| valor_imovel_centavos | bigint | |
| valor_financiado_centavos | bigint | |
| valor_avaliacao_centavos | bigint | |
| entrada_centavos | bigint | |
| fgts_centavos | bigint | |
| subsidio_centavos | bigint | |
| numero_contrato | text | |
| data_assinatura | date | |
| proxima_cobranca | date | default hoje |
| intervalo_cobranca | smallint | default 3, `check in (1,2,3,5,7)` |
| qtd_cobrancas | integer default 0 | |
| ultima_cobranca | timestamptz | |
| observacoes | text | |
| finalizado_em | timestamptz | quando entrou em concluído/cancelado |
| anexos_apagar_em | date | calculado (RN-14) |
| anexos_aviso_em | date | dia em que saiu o aviso de exclusão (o aviso não vai duas vezes) |
| criado_em | timestamptz | |
| atualizado_em | timestamptz | RN-12 |

Índices: `(conta_id, etapa)`, `(conta_id, corretor_id)`, `(conta_id, proxima_cobranca)`, `(conta_id, atualizado_em)`, trigram em `nome` para busca.

### clientes_remuneracao (só gestor)
| Campo | Tipo | Nota |
|---|---|---|
| cliente_id | uuid pk → clientes | |
| conta_id | uuid | |
| pct_contrato | numeric(6,3) | congelado na assinatura (RN-07) |
| pct_proprio | numeric(6,3) | override manual |
| remuneracao_recebida_em | date | RF-56 |

### documentos
| Campo | Tipo | Nota |
|---|---|---|
| id | uuid pk | |
| conta_id, cliente_id | uuid | |
| tipo | text | código de um dos 12 (lista abaixo) |
| recebido_em | date null | null = pendente |
| marcado_por | uuid → "user" | |

`unique (cliente_id, tipo)`. Os 12 tipos ficam numa tabela fixa `tipos_documento (codigo, nome, grupo, ordem)` para a lista ser igual em todo lugar.

Lista copiada do protótipo (P-01). O `codigo` é a chave que o protótipo usa em `docs` e `arquivos`, para o importador não precisar de tradução. "Outros arquivos (simulação, laudo, contrato…)" não é um tipo: é `arquivos.tipo_documento = 'outros'`.

| Grupo | Ordem | `codigo` | Nome |
|---|---|---|---|
| comprador | 1 | `rg` | RG ou CNH |
| comprador | 2 | `cpf` | CPF |
| comprador | 3 | `civil` | Certidão de nascimento ou casamento |
| comprador | 4 | `resid` | Comprovante de residência |
| comprador | 5 | `renda` | Comprovante de renda (3 últimos holerites) |
| comprador | 6 | `ctps` | Carteira de trabalho |
| comprador | 7 | `ir` | Declaração de Imposto de Renda |
| comprador | 8 | `fgts` | Extrato do FGTS |
| imovel_vendedor | 1 | `matr` | Matrícula atualizada do imóvel |
| imovel_vendedor | 2 | `iptu` | Carnê do IPTU |
| imovel_vendedor | 3 | `vend` | Documentos do vendedor |
| imovel_vendedor | 4 | `form` | Formulários assinados |

### arquivos
| Campo | Tipo | Nota |
|---|---|---|
| id | uuid pk | |
| conta_id, cliente_id | uuid | |
| tipo_documento | text → tipos_documento | código; null = "Outros arquivos" |
| nome | text | nome original |
| caminho | text | `conta_id/cliente_id/id.ext` |
| tamanho | integer | bytes, de 1 a 20.971.520 (20 MB) |
| mime | text | |
| enviado_por | uuid → "user" | |
| enviado_em | timestamptz | |
| apagado_em | timestamptz | RN-14 |

### historico
| Campo | Tipo |
|---|---|
| id | uuid pk |
| conta_id, cliente_id | uuid |
| usuario_id | uuid → "user" (null = sistema) |
| tipo | tipo_historico |
| texto | text |
| criado_em | timestamptz |

Sem limite de entradas (D-20). Visibilidade para o corretor conforme P-03 (filtro por `tipo`).

### historico_percentual (só gestor)
| Campo | Tipo |
|---|---|
| id | uuid pk |
| conta_id | uuid |
| percentual | numeric(6,3) |
| alterado_por | uuid |
| criado_em | timestamptz |

### auditoria (só inserção; leitura do gestor)
| Campo | Tipo |
|---|---|
| id | bigint identity pk |
| conta_id | uuid |
| usuario_id | uuid |
| acao | acao_auditoria |
| entidade | text (`cliente`, `arquivo`, …) |
| entidade_id | uuid |
| detalhe | jsonb (campos alterados, sem valores sensíveis) |
| criado_em | timestamptz |

### push_inscricoes
| Campo | Tipo |
|---|---|
| id | uuid pk |
| usuario_id | uuid |
| endpoint | text unique |
| chaves | jsonb (p256dh, auth) |
| criado_em | timestamptz |

### eventos_asaas
| Campo | Tipo |
|---|---|
| id | text pk (id do evento) |
| tipo | text |
| conta_id | uuid null (`on delete set null`) |
| pagamento_id | text null |
| assinatura_id | text null |
| status | text null (status da fatura lido da API, não do corpo) |
| valor_centavos | bigint null |
| vencimento | date null |
| external_reference | text null |
| resultado | text null (ex.: `aplicado`, `sem_conta`, `ignorado`) |
| recebido_em | timestamptz |
| processado_em | timestamptz |

Sem o corpo do webhook (fase 4): só ids e o que a releitura da API do Asaas achou, nada do pagador. Retenção de 5 anos: a rotina diária apaga os de `recebido_em` com mais de 5 anos.

### contas_encerradas (M-10)
| Campo | Tipo |
|---|---|
| conta_id | uuid pk (sem FK: a conta já foi apagada) |
| nome_escritorio | text |
| documento_titular | text |
| asaas_customer_id | text null |
| termos_versao, termos_aceitos_em | aceite do gestor no momento da exclusão |
| assinatura_criada_em | timestamptz null |
| cancelada_em | date null (`acesso_ate` ou o dia do pedido) |
| excluida_em | date not null |

O mínimo para obrigação fiscal e defesa em disputa de cobrança, guardado por 5 anos (a rotina diária apaga depois). RLS ligada, sem política para `app_user`; `app_system` só lê e apaga (insere só `excluir_conta_cancelada`). `delete` em `contas` foi revogado do `app_system`: a conta só some por essa função.

### eventos_produto (M-9)
| Campo | Tipo |
|---|---|
| id | bigint identity pk |
| nome | text (`[a-z_]`, nomes do catálogo em `src/regras/telemetria.ts`) |
| conta_id | uuid null → contas (`on delete cascade`); nulo para o visitante |
| perfil | text null (`gestor`, `funcionaria`, `corretor`, `admin_sistema`, `visitante`) |
| status_conta | text null (status da conta no momento; `cortesia` = pendente com `ativa_ate` em vigor) |
| origem | text null (`web`, `pwa`; só eventos de tela) |
| props | jsonb objeto, até 1 KB, só as chaves do esquema do evento |
| criado_em | timestamptz (horário do servidor) |

Telemetria de produto (ARQUITETURA, "Telemetria"). Dado pseudonimizado (`conta_id` + `perfil` + horário identificam o gestor no plano Simples): sem `usuario_id`, IP, user agent, e-mail, nome, documento nem texto livre. RLS ligada, sem política; nenhum grant ao `app_user`; `app_system` insere, lê e apaga. Retenção de 13 meses pela rotina diária.

### alertas_sistema
| Campo | Tipo |
|---|---|
| alerta | text (`[a-z_]`, ex.: `telemetria_volume_alto`) |
| dia | date (dia contado, fuso de Brasília) |
| enviado_em | timestamptz |

Chave `(alerta, dia)`: o e-mail de cada alerta da rotina diária sai no máximo uma vez por dia, mesmo se a rotina rodar duas vezes. A linha só fica gravada se o envio sair. Sem dado pessoal. RLS ligada, sem política; só `app_system` lê e insere.

### registros_acesso (Marco Civil, art. 15)
| Campo | Tipo |
|---|---|
| id | bigint identity |
| usuario_id | uuid (sem chave estrangeira: o registro dura os 6 meses mesmo se o usuário for excluído) |
| ip | text (até 64; do `cf-connecting-ip`) |
| criado_em | timestamptz |

Uma linha por sessão criada (login), gravada pelo `databaseHooks.session.create.after` do Better Auth (`worker/auth.ts`); a falha da gravação vai para o log e não derruba o login. A rotina diária apaga o que passa de 6 meses. RLS ligada, sem política; só `app_system` lê, insere e apaga. Prometido na Política de Privacidade v2, §6.

## 4. Funções auxiliares (security definer)

```sql
-- usuário da transação: set_config('app.usuario_id', <id da sessão>, true), feito pelo withUser do Worker
meu_usuario_id() returns uuid  -- nullif(current_setting('app.usuario_id', true), '')::uuid
-- perfil do usuário logado na conta (null se não for membro ativo)
meu_perfil(conta uuid) returns perfil
-- corretor_id do usuário logado na conta (null se não for corretor)
meu_corretor_id(conta uuid) returns uuid
-- conta pode receber escrita? ativa (com cancelamento agendado, até acesso_ate), em_atraso até o 7º dia depois de
-- vencimento_em_aberto (RN-16, calculado aqui mesmo que a rotina falhe) ou cortesia (ativa_ate >= hoje)
conta_ativa(conta uuid) returns boolean
-- "hoje" no fuso do Brasil
hoje_br() returns date  -- (now() at time zone 'America/Sao_Paulo')::date
-- a transação está importando o protótipo? (current_setting('app.importando', true) = 'on')
em_importacao() returns boolean
-- importação do protótipo (RF-90, D-40): confere gestor, conta ativa, conta vazia, não importada e origem livre;
-- liga app.importando e grava contas_config, historico_percentual, corretores, clientes, remuneração, documentos e histórico
importar_prototipo(conta uuid, dados jsonb) returns jsonb
-- lembrete por e-mail do próprio usuário na conta (app_user); funciona com a conta em qualquer status
definir_lembrete_email(conta uuid, ligado boolean) returns void
```

Funções da cobrança (fase 4): `security definer`, donas `postgres`, `search_path = pg_catalog, public, pg_temp`, `execute` só para o `app_system`. Quem chama já conferiu a sessão e o perfil.

```sql
aplicar_assinatura_asaas(conta, p_customer_id, p_subscription_id)  -- ids do Asaas; limpa acesso_ate e cancelamento_pedido_em
aplicar_situacao_assinatura(conta, p_status, p_vencimento_em_aberto) -- resultado de situacaoAssinatura (src/regras/assinatura.ts)
agendar_cancelamento(conta, p_acesso_ate)  -- cancelamento_pedido_em = now(); na desistência, p_acesso_ate nulo
desfazer_cancelamento(conta)               -- "voltar a assinar"
trocar_plano(conta, p_plano) returns int   -- para o Simples: desativa F e C e revoga convites antes; devolve os desativados
definir_cortesia(conta, p_plano, p_ativa_ate, p_admin_id) -- confere "adminSistema" do p_admin_id, recusa data nova no
                                           -- passado (repetir a atual é aceito), p_plano nulo mantém, p_ativa_ate nulo
                                           -- encerra; grava auditoria (entidade cortesia, antes e depois)
-- M-10 (exclusão de conta cancelada)
exclusao_em(conta) returns date            -- security invoker; cancelada: coalesce(acesso_ate, cancelamento_pedido_em)+90; senão nulo.
                                           -- execute também para app_user (/api/eu devolve exclusaoEm)
marcar_aviso_exclusao(conta)               -- exclusao_aviso_em = hoje_br(); só conta cancelada
excluir_conta_cancelada(conta) returns boolean -- as 5 condições: cancelada; aviso há 7 dias ou mais; 90 dias passados
                                           -- (exclusao_em < hoje; sem data, não exclui); nenhum arquivo com apagado_em nulo
                                           -- (erro arquivos_no_storage: o Worker apaga do S3 antes); trava a linha (for update).
                                           -- Grava contas_encerradas, apaga arquivos, membros e a conta (cascata) com
                                           -- app.importando ligado, e os "user" que ficaram sem conta (nunca adminSistema)
```

`aplicar_assinatura_asaas` e `desfazer_cancelamento` também limpam `exclusao_aviso_em`.

## 5. Políticas RLS (resumo)

| Tabela | Ler | Gravar |
|---|---|---|
| contas | membro ativo (só as colunas das telas) | gestor (só `nome_escritorio`); cobrança só pelas funções do §4 |
| contas_config | gestor | gestor + `conta_ativa` |
| membros | gestor e funcionária da conta; o próprio usuário | `lembrete_email` só por `definir_lembrete_email`; update de `status`: gestor desativa F e C, funcionária desativa C, ninguém desativa gestor; insert só por `aceitar_convite` e pelo cadastro |
| convites | gestor e funcionária (sem `token_hash`) | gestor convida F e C, funcionária convida C, + `conta_ativa` |
| corretores | gestor, funcionária | gestor, funcionária + `conta_ativa` |
| clientes | gestor, funcionária; corretor onde `corretor_id = meu_corretor_id` | gestor, funcionária + `conta_ativa` |
| clientes_remuneracao | gestor | gestor + `conta_ativa` |
| documentos | como clientes | gestor, funcionária; corretor só via gatilho de anexo |
| arquivos | como clientes | inserir: gestor, funcionária, corretor (próprios); apagar: gestor, funcionária |
| historico | gestor, funcionária; corretor conforme P-03 | inserir: gestor, funcionária; gatilhos |
| historico_percentual | gestor | gatilho ao mudar percentual |
| auditoria | gestor | gatilhos; `app_user` insere só `ver` e `baixar` em nome próprio, na conta em que é do escritório; o corretor registra `ver` (entidade `cliente`) e `baixar` só nos próprios clientes (fase 3) |
| push_inscricoes | o próprio usuário | o próprio usuário |
| eventos_asaas | ninguém | só Worker |
| eventos_produto | ninguém (só `app_system`) | só Worker (`app_system`) |
| alertas_sistema | ninguém (só `app_system`) | só a rotina diária (`app_system`) |
| registros_acesso | ninguém (só `app_system`) | login (Better Auth) e rotina diária (`app_system`) |

Storage (`documentos`): inserir quando o primeiro segmento do caminho é uma conta em que o usuário pode anexar para aquele cliente; **sem select** para usuários comuns.

## 6. Gatilhos

| Gatilho | Tabela | Faz |
|---|---|---|
| `tg_atualizado_em` | clientes, documentos, arquivos, historico | Atualiza `clientes.atualizado_em` (RN-12) |
| `tg_etapa` | clientes (update de etapa) | Histórico de etapa; RN-06 (data de hoje); `finalizado_em`; recalcula `anexos_apagar_em` (RN-14/15) |
| `tg_assinatura` | clientes (update de data_assinatura) | RN-07 (congela `contas_config.percentual_atual` em `pct_contrato`); RN-11 (apagar data limpa); histórico tipo `contrato` |
| `tg_anexo_recebido` | arquivos (insert) | Marca o documento como recebido (RF-23) e escreve no histórico com o nome de quem anexou |
| `tg_percentual` | contas_config (update de percentual_atual) | Insere em `historico_percentual` |
| `tg_auditoria` | clientes, corretores, arquivos, membros | Grava criar/alterar/excluir em `auditoria` |
| `tg_limite_plano` | membros (insert/update) | Recusa funcionária e corretor ativos em conta do plano `simples` (RN-18) |
| `tg_limite_convite` | convites (insert) | Recusa convite em conta `simples` e segundo convite/funcionária (RN-18) |
| `user_sai_do_admin` | "user" (update de adminSistema para false) | Apaga a linha de `twoFactor` e desliga `twoFactorEnabled` (M-8) |

Com `em_importacao()` verdadeiro (só dentro de `importar_prototipo` e da rotina diária de anexos, que também liga `app.importando`: apagar anexo pelo prazo ou marcar o aviso não é atualização do processo), os gatilhos de clientes não tocam em `atualizado_em`, `finalizado_em` e `data_assinatura` nem escrevem histórico, e `tg_atualizado_em`, `tg_auditoria` e `tg_percentual` não agem: as datas e os percentuais do protótipo ficam como estão. `anexos_apagar_em` continua calculado.

## 7. Views (só gestor)

- `vw_remuneracao`: por cliente, percentual usado (RN-08), remuneração (RN-09), cota (RN-10), contratado (RN-05).
- `vw_vgv_periodo`: VGV contratado por mês.
- `vw_vgv_origem`: contratos, VGV, financiado, remuneração e em andamento por corretor/cliente direto.

As views filtram por `meu_perfil(conta_id) = 'gestor'` (um único papel, `app_user`, atende todos os perfis) e são `security_invoker` + `security_barrier`: valem a RLS das tabelas de quem consulta e o filtro de perfil roda antes de qualquer filtro de quem consulta.

## 8. Mapeamento do protótipo (importador)

O mapeamento campo a campo está na spec da fase 2 (`docs/superpowers/specs/2026-11-22-fase-2-migracao-design.md`, seção 10.3). Resumo:

- O arquivo é o JSON do botão "Exportar JSON" do protótipo (`formato: "central-prototipo"`, `versao: 1`, `origem` = uuid da cópia; D-40).
- O Worker converte o arquivo (`src/regras/importacao.ts`): reais viram centavos, os nomes de etapa e modalidade viram os enums, as datas ISO dos documentos viram o dia em Brasília e os ids do protótipo viram um mapa `idOrigem`.
- A função `importar_prototipo(conta, dados)` grava tudo numa transação, com `app.importando` ligado (seção 6), e preserva as datas e os percentuais originais.
- Os anexos (`arquivos`) não migram: são reenviados à mão.
