# Arquitetura do software

Central do Correspondente · versão 0.2 · 15/11/2026 (revista com o design da fase 1: Better Auth e Worker como API)

## 1. Visão geral

```mermaid
flowchart LR
    subgraph Cliente["Navegador / PWA"]
        SPA[React + Vite<br/>SPA]
        SW[Service Worker<br/>push + cache]
    end

    subgraph CF["Cloudflare"]
        W[Worker Hono<br/>assets + /api]
        BA[Better Auth<br/>/api/auth/*]
        CRON[Cron Triggers]
        HD[Hyperdrive]
        LP[Página de venda<br/>estática]
    end

    subgraph SB["Supabase (São Paulo), só hospedagem"]
        PG[(Postgres<br/>RLS + gatilhos)]
        ST[(Storage S3<br/>bucket privado)]
    end

    ASAAS[Asaas]
    MAIL[E-mail por API HTTP]
    WA[WhatsApp<br/>wa.me]

    SPA -- /api, cookie de sessão --> W
    W --- BA
    W -- app_user + set_config --> HD --> PG
    W -- link temporário --> ST
    CRON --> W
    W -- push --> SW
    W --> MAIL
    ASAAS -- webhook --> W
    W -- API --> ASAAS
    SPA --> WA
```

**Princípio:** o navegador só fala com o Worker (`/api`), na mesma origem e com cookie de sessão do Better Auth. Toda rota de domínio roda numa transação como `app_user`, com `set_config('app.usuario_id', <id da sessão>, true)`, e quem decide o acesso é a RLS do Postgres (`withUser`). O papel `app_system` (que ignora a RLS) fica restrito ao Better Auth, ao cadastro de escritório, ao aceite de convite e a rotinas do sistema que recebem a conta explícita.

## 2. Componentes

### 2.1 Front-end (SPA)

- **React + Vite + TypeScript**, servido como assets estáticos pelo Worker.
- Roteamento no cliente (React Router). Cache e sincronização com TanStack Query: sem tempo real, as listas atualizam ao voltar para a aba, depois de gravar e a cada 30 s (D-32).
- Cliente do Better Auth (`better-auth/react`) só para sessão: entrar, sair, confirmar e-mail, recuperar senha.
- **Zod** para validar formulários (CPF/CNPJ, telefone, e-mail) com os mesmos esquemas usados pelo Worker (`src/regras/esquemas.ts`).
- `src/regras/`: funções puras das regras de exibição (ativo, parado, situação da cobrança, mensagens de WhatsApp, documentos, planos). Testadas com Vitest.
- Visual: Tailwind v4 + shadcn/ui com tokens em variáveis CSS (só tema escuro, `docs/DESIGN-SISTEMA.md`); o visual do protótipo entra nesses tokens na fase 2.
- **PWA:** manifest, ícones e service worker (cache do app + recebimento de push).
- Redução de fotos acima de 2,5 MB no navegador (canvas → JPG 2.200 px). HEIC precisa de conversão por biblioteca no navegador, porque só o Safari decodifica HEIC nativamente.
- Relatório de VGV: planilha (.xlsx) e PDF gerados no navegador a partir da view de remuneração, só para o gestor.

### 2.2 Cloudflare Worker (`worker/`)

Um único Worker (Hono) serve a SPA e expõe a API inteira. A cada pedido ele abre as conexões pelo Hyperdrive (`DB_APP` como `app_user`, `DB_SYSTEM` como `app_system`), lê a sessão do Better Auth e fecha as conexões depois da resposta.

| Rota | Função | Fase |
|---|---|---|
| `/api/auth/*` | Better Auth: entrar, sair, confirmar e-mail, recuperar senha | 1 |
| `POST /api/cadastro` | Cadastro aberto de escritório (conta nasce `pendente`) | 1 |
| `GET /api/eu` | Usuário da sessão, os escritórios em que é membro ativo e `termosPendentes` (versão aceita diferente da atual, fase 3). Na fase 4, a mais: `adminSistema` no usuário e, por escritório, `ativaAte`, `faturaVencidaEm`, `acessoAte`, `cancelamentoAgendado` e `exclusaoEm` (conta cancelada: dia em que os dados serão apagados) | 1 |
| `POST /api/termos/aceitar` | Novo aceite dos termos: grava a versão atual e a data só para o usuário da sessão, como `app_system` (RF-67) | 3 |
| `GET /api/contas/:contaId/equipe` | Membros e convites pendentes | 1 |
| `POST /api/contas/:contaId/convites` | Convidar funcionária/corretor; o banco aplica o limite do plano (RN-18) | 1 |
| `POST /api/contas/:contaId/convites/:id/reenviar` · `DELETE …/convites/:id` | Reenviar (token novo) e cancelar convite | 1 |
| `POST /api/contas/:contaId/membros/:id/desativar` | Desativar acesso (a linha fica) | 1 |
| `GET /api/convites/:token` · `POST /api/convites/:token/aceitar` | Ver e aceitar convite (públicas) | 1 |
| `GET · POST /api/contas/:contaId/clientes` | Lista (todos os clientes da conta, com documentos) e cadastro | 2 |
| `GET · PATCH · DELETE /api/contas/:contaId/clientes/:id` | Ficha (grava auditoria `ver`; remuneração só para G), salvamento automático e exclusão | 2 |
| `PUT /api/contas/:contaId/clientes/:id/documentos/:tipo` | Marcar ou desmarcar documento | 2 |
| `POST /api/contas/:contaId/clientes/:id/historico` · `…/cobrancas` | Nota livre; registrar cobrança depois do "Enviou?" (RN-13, D-39) | 2 |
| `PATCH /api/contas/:contaId/clientes/:id/remuneracao` | Percentual próprio e remuneração recebida (G) | 2 |
| `POST /api/contas/:contaId/clientes/:id/arquivos` | Anexar: grava a linha sob RLS, envia ao S3 e só então confirma | 2 |
| `GET /api/contas/:contaId/arquivos/:id/link` · `DELETE …/arquivos/:id` | Link temporário (até 5 min, auditoria `baixar`); remover anexo | 2 |
| `GET · POST · PATCH · DELETE /api/contas/:contaId/corretores…` | Corretores parceiros, com o status do acesso ao portal | 2 |
| `GET /api/contas/:contaId/vgv` · `PUT …/percentual` | VGV e comissões e percentual atual (G) | 2 |
| `POST /api/contas/:contaId/importacao` | Importar o JSON do protótipo pela função `importar_prototipo` (G, D-40) | 2 |
| `GET /api/contas/:contaId/portal/clientes` · `…/portal/clientes/:id` | Portal do corretor: só os clientes dele (RLS) e só a lista fechada de campos (sem CPF, contrato, cobrança nem dinheiro); a ficha grava auditoria `ver`. 404 para quem não é corretor ativo da conta. O corretor anexa e abre arquivos pelas rotas de arquivos acima | 3 |
| `GET /api/contas/:contaId/assinatura` | Plano, status, valor, próximo vencimento, última fatura (com link do Asaas), cancelamento, `acessoAte`, primeiro pagamento, se ainda pode desistir e o estado do estorno; documento do titular mascarado (G) | 4 |
| `POST /api/contas/:contaId/assinatura` | Pagar (conta pendente) ou assinar de novo, com `{ forma: "cartao" \| "pix" }` (400 sem ela; D-44): cria cliente e assinatura no Asaas no valor de `PLANOS` e na forma escolhida e devolve `{ faturaUrl }`; repetir não gera outra fatura, só acerta a forma (G) | 4 |
| `POST …/assinatura/conferir` | "Já paguei": relê o Asaas só com os ids guardados; 1 por 30 s por conta, senão 429 `aguarde` (G) | 4 |
| `POST …/assinatura/plano` | Trocar de plano: valor novo no Asaas a partir da próxima fatura e `trocar_plano`, que no Simples desativa funcionária e corretores antes (G) | 4 |
| `POST …/assinatura/cancelar` · `…/retomar` · `…/desistir` | Cancelar no fim do período pago (motivo de lista fechada), voltar a assinar durante o agendamento, desistir com estorno em até 7 dias do primeiro pagamento (G) | 4 |
| `GET · PUT /api/contas/:contaId/preferencias` | `{ lembreteEmail }` do próprio membro, com a conta em qualquer status | 4 |
| `GET /api/contas/:contaId/vgv/relatorio?de=&ate=` | Relatório de VGV e comissões do período (G, auditoria `exportar`) | 4 |
| `GET /api/contas/:contaId/exportacao` | Todos os dados do escritório, sem anexos, também em modo leitura (G, auditoria `exportar`; contrato em "Exportação dos dados do escritório", abaixo) | 4 |
| `POST · DELETE /api/push/inscrever` · `GET /api/push/chave` · `POST /api/push/teste` | Inscrição de push do aparelho, chave VAPID pública e envio de teste (1 por minuto) | 4 |
| `GET /api/sistema/contas?busca=&status=&cortesia=true` · `PATCH /api/sistema/contas/:id` | Painel do sistema (seção abaixo): lista com contagem por status e de cortesia; cortesia e plano por `definir_cortesia` (só `adminSistema`, com segundo fator) | 4 |
| `POST /api/webhooks/asaas` | Eventos do Asaas (token no cabeçalho `asaas-access-token`): o corpo só dispara a releitura da API | 4 |
| `POST /api/eventos` · `POST /api/contas/:contaId/eventos` | Telemetria de tela (seção abaixo): visitante sem sessão e membro da conta | 4 |

Contrato da fase 4: os esquemas Zod de pedido e resposta dessas rotas ficam em `src/regras/esquemas.ts` (seção "Fase 4"). Rotas de assinatura em `worker/rotas/assinatura.ts` (só gestor; outro perfil recebe 404), webhook em `worker/rotas/webhook-asaas.ts`.

Erros das rotas de assinatura (`{ erro }`, às vezes com mais campos):

| Status | `erro` | Quando |
|---|---|---|
| 503 | `asaas_nao_configurado` | `ASAAS_API_URL` fora do sandbox e da produção, ou sem chave |
| 502 | `asaas_indisponivel` | o Asaas falhou ou não respondeu; nada foi gravado |
| 409 | `sem_assinatura` | cancelar ou desistir sem assinatura no Asaas |
| 409 | `ja_cancelada` | cancelar ou desistir de novo |
| 409 | `cancelamento_agendado` | assinar com a assinatura atual `INACTIVE` (cancelamento agendado): usar "voltar a assinar" |
| 409 | `sem_cancelamento_agendado` | voltar a assinar sem cancelamento agendado |
| 409 | `fora_do_prazo` | desistir depois de 7 dias do primeiro pagamento (`DIAS_DESISTENCIA`) |
| 409 | `sem_fatura_em_aberto` | assinar quando o Asaas não tem fatura em aberto para abrir |
| 429 | `aguarde` + `tentarEm` | "Já paguei" de novo em menos de 30 s (por conta, gravado em `ultima_conferencia_em` num update atômico) |

Comportamento:
- **Assinar** (`POST .../assinatura`): reaproveita cliente e assinatura ativa achados pelo `externalReference` (= id da conta) antes de criar, para não duplicar em nova tentativa.
- **Trocar plano** (D-30): `PUT` do valor na assinatura existente, sem `updatePendingPayments`; a fatura já gerada fica com o valor antigo. Para o Simples, `trocar_plano` desativa F e C.
- **Cancelar**: assinatura `INACTIVE` no Asaas, faturas `PENDING` que vencem depois do fim do período pago são apagadas (ids na auditoria), `agendar_cancelamento(fim)`. Sem fatura paga, a conta vira `cancelada` na hora.
- **Voltar a assinar**: `ACTIVE` com `nextDueDate` no dia seguinte ao `acesso_ate` (ou um mês depois, se uma fatura apagada foi restaurada), restaura as faturas apagadas pela auditoria do cancelamento e chama `desfazer_cancelamento`.
- **Desistir** (até 7 dias do primeiro pagamento): estorna as faturas pagas (cartão e Pix por `/refund`; boleto, se algum dia houver, por `/bankSlip/refund`, que exige celular do cliente e por isso o boleto saiu, D-44), apaga a assinatura e cancela na hora. Resposta `{ estorno: { status: "em_processamento", url? } }`. Estorno recusado pelo Asaas (400, ex.: saldo) não impede a desistência: a rotina diária tenta de novo por 30 dias. Escrita (`POST`, `PUT`, `PATCH`, `DELETE`) em `/api/contas/:contaId/*` com a conta sem gravar responde `403 { erro: "conta_somente_leitura", status }` (`CONTA_SOMENTE_LEITURA` em `worker/rotas/comum.ts`); ficam fora da checagem desativar membro, as rotas de assinatura, push, preferências, telemetria e exportação. `sem_permissao` fica para falta de permissão real.

**Painel do sistema** (`worker/rotas/sistema.ts`, RF-68, H4). Lê e grava como `app_system` (vê todas as contas), depois de conferir, com o usuário lido do banco no próprio pedido e nesta ordem, em toda rota `/api/sistema/*`:

| Status | Corpo | Quando |
|---|---|---|
| 401 | `{ erro: "nao_autenticado" }` | sem sessão |
| 403 | `{ erro: "sem_permissao" }` | o usuário não tem `adminSistema` |
| 403 | `{ erro: "segundo_fator_pendente" }` | administrador sem o segundo fator cadastrado (`twoFactorEnabled`); a tela leva ao cadastro |

- `GET /api/sistema/contas`: query `esquemaBuscaContasSistema` (`busca` por nome do escritório, texto puro, sem curinga; `status`; `cortesia=true` só com `ativa_ate >= hoje_br()`; combináveis; valor inválido → 400 `validacao`). Resposta `esquemaContasSistema`: nome, e-mail do gestor, CPF/CNPJ mascarado, plano, status, `ativaAte`, criada em; nenhum dado de cliente. `contagem` (todos os status, zero incluído) e `contagemCortesia` contam sempre todas as contas, sem os filtros.
- `PATCH /api/sistema/contas/:id` `{ plano?, ativaAte? }` (`esquemaCortesia`): grava por `definir_cortesia` (confere o administrador, auditoria com antes e depois). `ativaAte` ausente mantém a data; `null` encerra a cortesia. Respostas: 204; 400 `validacao` (corpo vazio, campo a mais, ou `campos: ["ativaAte"]` para data nova no passado); 404 `nao_encontrado`.

**Segundo fator** (M-8): plugin `twoFactor` do Better Auth em `/api/auth/two-factor/*` (sem rota própria): `enable` `{ password }`, `verify-totp` `{ code }` (confirma o cadastro e serve ao login depois de `twoFactorRedirect`), `verify-backup-code` `{ code }`, `generate-backup-codes` `{ password }`. Regras no servidor (`worker/auth.ts`):
- `trustDevice` é sempre `false` em `verify-*` (hook `before`), seja qual for o corpo: nenhum aparelho fica dispensado do código.
- `verify-totp` e `verify-backup-code`: 5 tentativas a cada 5 minutos por IP (`rateLimit` no banco), depois `429`. No login, o plugin ainda trava o desafio depois de 5 erros e, pela trava declarada em `accountLockout` (5 erros seguidos, de qualquer IP e em qualquer desafio), a conta por 15 minutos: `429` com `code: "ACCOUNT_TEMPORARILY_LOCKED"`, mesmo com o código certo. A trava sai no log (`onde: "auth"`, `evento: "segundo_fator_travado"`, `motivo` e o id do usuário; nunca e-mail, código nem IP) no erro que trava e em cada tentativa recusada enquanto dura.
- Ao confirmar o cadastro (primeiro `verify-totp` com sessão), as outras sessões do usuário caem (hook `after`); fica só a sessão nova.
- Segredo TOTP e códigos de recuperação ficam cifrados com o `BETTER_AUTH_SECRET` na tabela `twoFactor` (só `app_system`). Trocar esse segredo invalida os dois: os administradores cadastram o segundo fator de novo.
- Tirar o `adminSistema` de alguém apaga a linha do segundo fator e desliga `twoFactorEnabled` (gatilho `user_sai_do_admin`).

**Telemetria** (`worker/rotas/eventos.ts`, `worker/telemetria.ts`; catálogo e esquemas em `src/regras/telemetria.ts`; tabela `eventos_produto`, MODELO-DE-DADOS). Sem dado pessoal: nada de `usuario_id`, IP, e-mail, nome, documento nem texto livre. `conta_id`, `perfil` e `status_conta` nunca vêm do corpo: saem da URL conferida, da sessão e da linha da conta. Grava como `app_system` (o `app_user` não tem grant na tabela); retenção de 13 meses na rotina diária. `POST /api/eventos` é anônima: em produção o Worker responde só no domínio próprio (`workers_dev` e `preview_urls` desligados no `wrangler.jsonc`), atrás da regra de rate limit da zona (`eventos-anonimos`), e a rotina diária alerta se o volume do dia passar do limite.

- Eventos de servidor (`EVENTOS_SERVIDOR`: `cadastro_concluido`, `assinatura_ativada`, `plano_trocado`, `primeiro_cliente_criado`, `gravacao_recusada_leitura`, `asaas_erro`, `cortesia_alterada`, `assinatura_cancelada`, `desistencia_pedida`, `status_conta_mudou`, `conta_dia_ativo`; e, quando as rotas existirem, `email_diario_alterado`, `lembrete_enviado`, `dados_escritorio_*`): só o Worker grava, por `registrarEvento`, dentro da transação da ação quando há uma (atrás de um savepoint). Props fora do catálogo ou erro do banco vão para o log e não derrubam a ação. O navegador não grava nenhum deles.
- `POST /api/cadastro` aceita `sessaoAnonimaId` (uuid, opcional) para ligar o `cadastro_concluido` ao funil da página de venda; valor inválido é ignorado, nunca recusa o cadastro.
- `POST /api/eventos` (visitante sem sessão; só `venda_assinar_clicado` e `cadastro_erro_validacao`): `{ sessaoAnonimaId: uuid, eventos: Evento[] }`. Grava `conta_id` nulo, `perfil` `visitante` e o `sessao_anonima_id` nas props. O id é aleatório, guardado no `sessionStorage` (nunca `localStorage` nem cookie) e descartado depois do cadastro.
- `POST /api/contas/:contaId/eventos` (membro ativo, qualquer perfil; os outros nomes de `EVENTOS_NAVEGADOR`): `{ eventos: Evento[] }`, sem `sessaoAnonimaId`. Vale com a conta em modo leitura (fora da checagem `conta_somente_leitura`).
- `Evento` = `{ nome, origem: "web" | "pwa", props }`, estrito: `props` só com as chaves do esquema daquele `nome` (`EVENTOS_NAVEGADOR`), até 1 KB; `tela` é `[a-z_]{1,40}`. Lote de 1 a 20 eventos e corpo até 8 KB. O horário é o do servidor. Cada evento é conferido à parte: o que tem nome fora do catálogo ou da rota, chave a mais ou props inválidas é descartado e os outros são gravados (a resposta conta os dois). Envelope inválido (chave a mais, `sessaoAnonimaId` ausente ou inválido, lote vazio ou acima de 20) ou corpo acima de 8 KB recusam o lote inteiro.
- Limite de taxa: 30 pedidos por minuto, contados no banco pelo Worker (`consumirLimite`, tabela `rateLimit`), por usuário com sessão ou por IP (`cf-connecting-ip`) do visitante. Ele substitui a regra da Cloudflare prevista na §10 da arquitetura da fase 4 (decisão do Arquiteto, 2026-12-10): não há binding nem regra no painel.

| Status | Corpo | Quando |
|---|---|---|
| 200 | `{ aceitos, descartados }` | lote conferido: `aceitos` gravados, `descartados` ignorados (pode ser `aceitos: 0`) |
| 400 | `{ erro: "validacao", campos: ["sessaoAnonimaId", …] }` | JSON quebrado (`campos: []`) ou envelope inválido: chave a mais (pelo nome dela), `sessaoAnonimaId` ausente ou inválido, `eventos` vazio ou acima de 20 |
| 401 | `{ erro: "nao_autenticado" }` | `…/contas/:contaId/eventos` sem sessão |
| 404 | `{ erro: "nao_encontrado" }` | não é membro ativo da conta (ou id inválido) |
| 409 | `{ erro: "sessao_ativa" }` | `POST /api/eventos` com sessão: o navegador descarta o lote e não tenta de novo (depois do cadastro, os eventos vão pela rota da conta) |
| 413 | `{ erro: "corpo_grande" }` | corpo acima de 8 KB |
| 429 | `{ erro: "muitas_tentativas" }` + `Retry-After` | mais de 30 pedidos por minuto, por usuário (com sessão) ou por IP (visitante) |

**Exportação dos dados do escritório** (H7; `worker/rotas/exportacao.ts`, esquema `esquemaExportacao` em `src/regras/esquemas.ts`). `GET /api/contas/:contaId/exportacao`, só o gestor ativo da conta, com a conta em qualquer status (pendente, cortesia, em atraso, suspensa, cancelamento agendado, cancelada até o dia da exclusão): é `GET`, fica fora do `conta_somente_leitura`. Lê como `app_user` numa consulta só (a RLS limita ao gestor e a consulta à conta da URL); o Postgres monta o JSON e o Worker repassa o texto. Grava auditoria `exportar` (entidade `conta`) e o evento `dados_escritorio_exportados` (T-24) como `app_system`; se a leitura ou a auditoria falham depois de conferido o gestor, grava `dados_escritorio_erro` (T-25) com `etapa` (`leitura` ou `auditoria`) e responde 500. O ZIP (um CSV por lista) é montado no navegador.

- Resposta 200 (`application/json`, `Cache-Control: no-store`): `{ geradoEm, escritorio: { nome, statusAssinatura, exclusaoEm }, clientes, corretores, documentos, historico }`.
  - `clientes`: todos os campos da ficha (contato, CPF, modalidade, etapa, valores em centavos, contrato, cobrança, observações), mais `pctContrato`, `pctProprio` e `remuneracaoRecebidaEm` (remuneração: só o gestor exporta). `corretorId` liga a `corretores`.
  - `corretores`: `id, nome, imobiliaria, whatsapp, creci, email, criadoEm, atualizadoEm`.
  - `documentos`: só os marcados como recebidos, `{ clienteId, tipo, nome, recebidoEm }`.
  - `historico`: `{ id, clienteId, tipo, texto, criadoEm }`, por cliente e data.
  - Sem anexos: nem a lista de `arquivos` nem o caminho no Storage (o nome do arquivo aparece só no texto do histórico, como na ficha); os arquivos se baixam pela ficha. Nada de outra conta.
  - Datas de calendário em `AAAA-MM-DD`; instantes em ISO com fuso; escritório sem clientes devolve listas vazias.

| Status | Corpo | Quando |
|---|---|---|
| 401 | `{ erro: "nao_autenticado" }` | sem sessão |
| 403 | `{ erro: "sem_permissao" }` | funcionária ou corretor da conta |
| 404 | `{ erro: "nao_encontrado" }` | não é membro ativo da conta (ou id inválido) |
| 410 | `{ erro: "retencao_encerrada", exclusaoEm }` | conta cancelada depois do dia da exclusão (`exclusao_em`), enquanto a rotina diária ainda não apagou; depois de apagada, 404 |
| 500 | `{ erro: "interno" }` | falha na leitura ou na auditoria (T-25) |

Tamanho: uma resposta só, sem paginação. O Worker não cria um objeto por linha (repassa o texto do Postgres), então o custo é a string em memória: um escritório com mil clientes e dezenas de linhas de histórico cada fica em poucos MB. Se uma conta chegar perto de dezenas de MB, a rota passa a paginar (§11 do desenho da fase 4).

A situação da assinatura sai sempre da API do Asaas (assinatura + faturas) pela função pura `situacaoAssinatura` (`src/regras/assinatura.ts`): removida → `cancelada`; `INACTIVE` → `ativa` até `acesso_ate`, depois `cancelada`; nenhuma fatura paga → `pendente`; fatura vencida → `em_atraso` até o 7º dia, `suspensa` a partir do 8º; senão `ativa`. O banco grava pelo `aplicar_situacao_assinatura` (MODELO-DE-DADOS §4).

O `usuarioId` vem sempre da sessão, nunca do corpo do pedido. O escritório ativo vem na URL; trocar o id não abre nada, porque a RLS confere por linha a participação em `membros`.

**Cron Triggers** (horários em Brasília; o cron da Cloudflare roda em UTC):

| Quando | Rotina |
|---|---|
| Diário 3h (6h UTC) | Exclusão programada de anexos: aviso por e-mail a G e F 5 dias antes (P-07), exclusão no dia de `anexos_apagar_em` e limpeza de objetos sem linha. Depois dela, `rotinaAssinaturas` (`worker/rotinas/assinaturas.ts`): reconciliação de cada conta com assinatura (ou cortesia vencida há 89+ dias) com o Asaas, conversão em `cancelada` de suspensa ou cortesia vencida há 90 dias (só com aceite dos termos `2026-12-v2`, contando os 90 dias no máximo desde o dia do aceite; apaga a assinatura no Asaas e avisa por e-mail), nova tentativa de estorno das desistências, aviso de exclusão 7 dias antes, exclusão M-10 (no máximo 20 por dia; com a linha travada, reconfere status, aviso há 7 dias e data de exclusão antes de tocar no S3; depois S3, Asaas e `excluir_conta_cancelada`), alerta de volume da telemetria (eventos de `eventos_produto` do dia anterior em Brasília: acima de 5.000 de visitantes ou 50.000 no total, log `telemetria_volume_alto` só com as contagens e e-mail aos `adminSistema`, no máximo um por dia pela tabela `alertas_sistema`) e retenção (`eventos_asaas` e `contas_encerradas` com 5 anos, `eventos_produto` com 13 meses, `registros_acesso` com 6 meses, `rateLimit` com 1 dia) |
| Diário 8h (11h UTC) | `rotinaLembrete` (`worker/rotinas/lembrete.ts`, D-45): para cada conta com `conta_ativa` e `ultimo_lembrete_em` diferente de hoje, marca o dia (a marca é o cadeado: rodar duas vezes não repete), conta as cobranças com a mesma `situacaoCobranca` da tela Cobrar hoje e, se houver, manda a gestor e funcionária ativos (nunca corretor) o push de cada aparelho inscrito e o e-mail (se `lembrete_email`). Só a quantidade e o link (`/e/:conta/cobrar?origem=push|email`); nada de nome, CPF ou valor. Push 404/410 apaga a inscrição. Telemetria `lembrete_enviado` por canal |

A passagem de `em_atraso` para só leitura no 8º dia não depende de cron: a própria `conta_ativa` compara `vencimento_em_aberto` com `hoje_br() - 7`; a reconciliação só atualiza o status para `suspensa`.

### 2.3 Banco (Postgres) e arquivos

- **Postgres 18**, schema em `db/migrations` (dbmate), versionado no repositório. Detalhes em [MODELO-DE-DADOS.md](MODELO-DE-DADOS.md).
- **Papéis:** o dono (migrations e comando `conta:liberar`), `app_user` (sem `BYPASSRLS`, todas as rotas de domínio) e `app_system` (`BYPASSRLS`, só os casos do §1).
- **RLS em todas as tabelas de domínio**, com funções auxiliares (`meu_usuario_id`, `meu_perfil`, `meu_corretor_id`, `conta_ativa`, `hoje_br`) que leem `app.usuario_id`.
- **Gatilhos** para as regras de integridade: RN-06, RN-07, RN-11, RN-12, RN-18 (limite do plano), RF-23 (anexo marca recebido), histórico de etapa, auditoria de alterações.
- **Views** de remuneração (RN-08 a RN-10) que só devolvem linhas ao gestor.
- **Login:** Better Auth 1.7.16 nas tabelas dele (`user`, `session`, `account`, `verification`, `rateLimit`), acessadas como `app_system`. Escritórios, membros e convites são tabelas nossas (D-31).
- **Storage (fase 2):** bucket `documentos` privado no Supabase Storage via API S3 (dados no Brasil), assinado no Worker (S3 v4). Caminho `conta_id/cliente_id/arquivo_id.ext`. O upload passa pelo Worker; o download é por link pré-assinado de até 5 minutos, gerado depois de conferir a permissão sob RLS. No desenvolvimento, s3mock.
- **Produção:** Supabase em São Paulo, plano pago (o gratuito pausa por inatividade); backup diário incluso. Conferir o preço atual antes da fase 4. O Worker chega ao banco pelo Hyperdrive.

## 3. Multi-escritório e perfis

- Toda tabela de negócio tem `conta_id`.
- `membros` liga usuário ↔ conta ↔ perfil, com `status` (`ativo` ou `desativado`). O corretor também tem `corretor_id`, que o liga ao cadastro de corretor daquela conta.
- O escritório ativo vem na URL e o navegador guarda o último usado; a RLS impede ler qualquer conta da qual a pessoa não é membro ativo, mesmo que o id seja adulterado.
- Convite: token no link, só o hash no banco, validade de 7 dias; o aceite (`aceitar_convite`) confere validade e e-mail e cria o membro.
- Limites por plano (RN-18): no Simples, só o gestor; no Com corretores, 1 gestor e 1 funcionária ativos e corretores ilimitados. Índice único parcial (1 gestor, 1 funcionária) + gatilhos `tg_limite_plano` em `membros` e `tg_limite_convite` em `convites` (convite pendente de funcionária conta no limite).
- Como a RLS só reconhece membros ativos, desativar funcionária e corretores na volta para o Simples já corta o acesso deles, sem apagar nada.

## 4. Segurança e LGPD

| Requisito | Como |
|---|---|
| Cada usuário só lê a própria conta | RLS por `conta_id` via `membros`, com o usuário vindo da sessão por `set_config` |
| Funcionária e corretor não veem receita | Percentual em `contas_config` e remuneração em `clientes_remuneracao`, com RLS só do gestor; views de VGV só do gestor |
| Corretor só vê os seus | RLS por `clientes.corretor_id = meu_corretor_id(conta_id)` |
| Campos de cobrança da conta | `plano`, `status_assinatura`, `ativa_ate`, `vencimento_em_aberto`, `acesso_ate`, `cancelamento_pedido_em` e `asaas_*` sem update para `app_user` nem `app_system`: mudam só pelas funções `security definer` da cobrança. O `app_user` não lê `documento_titular` nem `asaas_*` |
| Cabeçalhos do HTML | `public/_headers`: CSP sem `'unsafe-inline'` (`default-src`, `script-src`, `style-src`, `font-src` e `connect-src` só `'self'`; `object-src` e `frame-ancestors` `'none'`), HSTS de 1 ano, `nosniff` e `Referrer-Policy: strict-origin-when-cross-origin`. Por isso o HTML não tem `<style>` nem `<script>` inline (a casca de carregamento está em `public/casca.js` e no `src/index.css`), a landing põe o CSS do motor por folha construída (`adoptedStyleSheets`) e o Zod roda sem `new Function` (`src/zod-sem-eval.ts`). O `_headers` não vale para `/api/*`: o Worker põe `nosniff` em todas as respostas dela. O `vite dev` não aplica o `_headers`; o e2e confere no build (`vite preview`) |
| Arquivos privados | Bucket privado, link temporário pelo Worker |
| Registro de quem abriu, alterou ou baixou | Tabela `auditoria`: alterações por gatilho; abertura da ficha (escritório e portal) e download gravados pelo Worker, sob a política `auditoria_registrar` |
| Termos antes do uso | `termosVersao` e `termosAceitosEm` no usuário, gravados no cadastro, no aceite de convite e no novo aceite (`POST /api/termos/aceitar`) quando a versão muda |
| Logs sem dados pessoais | Workers Logs em produção (fase 3). O Worker registra só nome do erro, código, constraint e rota: nunca nome, CPF, e-mail, telefone, nome de arquivo nem o `detail` de erro do Postgres |
| Prazo dos anexos | Rotina diária (RN-14) |
| Backup diário | Backup do plano pago do Supabase + exportação da conta pelo gestor |
| Dados no Brasil | Postgres e Storage no Supabase em São Paulo |
| Segredos | CriptEnv (D-35): no container de desenvolvimento por `criptenv run`; em produção, segredos do Worker gravados a partir do CriptEnv. Nunca `.env` com valores no disco nem no repositório |
| Painel do sistema | Só `adminSistema` com segundo fator (TOTP) cadastrado, conferidos no banco a cada pedido; sem "confiar neste aparelho"; 5 tentativas de código a cada 5 minutos; CPF/CNPJ mascarado e nenhum dado de cliente das correspondentes |
| Abuso no cadastro aberto | Limite de tentativas do Better Auth guardado no banco; Turnstile se aparecer spam |

Papel na LGPD: a correspondente é a **controladora** dos dados dos clientes dela; nós somos **operadores**. Os termos precisam dizer isso, e também que os dados são compartilhados com o corretor que indicou o cliente.

## 5. Integrações

### Asaas
- Na assinatura: criar o cliente (customer) com CPF/CNPJ e e-mail do gestor, sem telefone nem endereço, e uma assinatura mensal com a forma escolhida no app (`POST /assinatura` com `{ forma: "cartao" | "pix" }` → `billingType` `CREDIT_CARD` ou `PIX`; nunca `UNDEFINED`, que ofereceria boleto, D-44). Escolher de novo atualiza a forma da assinatura e da fatura em aberto no valor de `PLANOS` (`src/regras/planos.ts`, fonte única do preço); guardar os ids na conta por `aplicar_assinatura_asaas`.
- Troca de plano: atualizar o valor da assinatura existente, sem criar outra e sem mexer nas faturas já geradas (D-30).
- Webhook em `/api/webhooks/asaas`, autenticado pelo token do painel do Asaas comparado em tempo constante. O corpo só fornece ids: o Worker relê assinatura e faturas na API e aplica `situacaoAssinatura`. Evento gravado em `eventos_asaas` pelo id na mesma transação (repetido é ignorado), sem o corpo.
- Link de fatura ou estorno só é devolvido se for `https:` em `asaas.com` ou subdomínio dele.
- Webhook, passo a passo (`worker/rotas/webhook-asaas.ts`): token errado → 401 sem tocar no banco; corpo validado por Zod; numa transação só: grava o id do evento (repetido → 200 `repetido`), acha a conta pelo `subscription` (sem conta → `sem_conta`), trava a linha, relê assinatura e faturas na API, confere id, `customer` e `externalReference` (divergente → `divergente`, nada muda) e aplica a situação (`aplicado` ou `sem_mudanca`). Evento fora de ordem não importa: vale o que a API diz agora. Erro na releitura → 500 e rollback (o Asaas reenvia). Log só com id, tipo, conta e resultado.
- Fatura paga abaixo do menor plano é tratada como suspeita (não ativa a conta) e vai para o log.
- Chamadas por conta e dia: reconciliação 2 (assinatura + faturas); cada evento do webhook 2; "Já paguei" até 2 a cada 30 s; abrir a tela Assinatura 2.
- URL da API em `ASAAS_API_URL` (`vars`): sandbox fora da produção. Outro endereço é recusado com 503 `asaas_nao_configurado`. Chave e token do webhook são segredos (`docs/SEGREDOS.md`).

### WhatsApp
- Só link `wa.me/55<ddd><número>?text=...`. Sem API oficial na v1.

### Push
- Web Push padrão: VAPID (RFC 8292) e payload cifrado em `aes128gcm` (RFC 8291), pela `@block65/webcrypto-web-push` 2.0 (MIT, só WebCrypto; a 1.x e a `@pushforge/builder` mandam o `aesgcm` antigo, que a Apple recusa). Chave pública e `mailto:` em `vars` (`VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`); chave privada (componente `d`, base64url) como segredo do Worker (`VAPID_PRIVATE_KEY`), gerada por `pnpm vapid:gerar`. Sem as duas, o lembrete sai só por e-mail. Envio em `worker/push.ts`; service worker em `public/sw.js` (só `push` e `notificationclick`, sem cache nem `fetch`); manifesto em `public/manifest.webmanifest` (no iPhone, o push só funciona com o app na tela de início).
- Inscrições em `push_inscricoes`; inscrição expirada (resposta 404/410) é apagada.

### E-mail
- O Worker não usa SMTP: envia por API HTTP, num módulo só. Local: API de envio do Mailpit (`EMAIL_API_URL`). Produção: Resend (D-38), escolhida pela presença de `EMAIL_API_KEY`.
- E-mails da fase 1: confirmação de cadastro, recuperação de senha, convite e aviso de conta existente.

## 6. Ambientes e entrega

| Ambiente | Front + Worker | Banco | E-mail | Asaas |
|---|---|---|---|---|
| Local | `pnpm docker:up`: container do app com `vite dev` (plugin da Cloudflare) | Postgres 18 em container | Mailpit | Sandbox |
| Testes e CI | Vitest no host e Playwright | Postgres 18 (`cc_test`, `cc_e2e`) | Mailpit | — |
| Produção (a partir da fase 3) | Cloudflare Workers | Supabase (São Paulo) via Hyperdrive | Resend (D-38) | Produção |

- Tudo em desenvolvimento roda em Docker (`compose.yaml`: Postgres, Mailpit, s3mock e o app), com os segredos do ambiente `development` do CriptEnv. Portas: app 3002, Postgres 5435, Mailpit 1028/8028, s3mock 9093. Detalhes em [SEGREDOS.md](SEGREDOS.md).
- GitHub Actions: jobs `app` (lint, tipos, unidade), `db` (RLS, gatilhos e rotas contra Postgres) e `e2e` em todo PR. O deploy entra antes do uso real da fase 3.
- Migrations sempre pelo repositório; nada de alterar o schema pelo painel em produção.
- Um ambiente de homologação pode ser criado na fase 3, se o uso real pedir.

## 7. Testes

| Camada | O quê |
|---|---|
| Regras (Vitest) | Ativo, parado, cobrança, percentual usado, remuneração, cota, mensagens |
| Gatilhos (SQL) | RN-06, RN-07, RN-11, RN-12, RN-18 (conta Simples recusa funcionária e corretor), anexo marca recebido |
| RLS (SQL) | Para cada perfil e para um usuário de outra conta: o que lê e o que grava em cada tabela. Inclui "funcionária não lê `clientes_remuneracao`" e "corretor não lê cliente de outro corretor" |
| Rotas do Worker (Vitest) | Cadastro, convites, equipe e sessão contra o banco de teste |
| Ponta a ponta (Playwright) | Fase 1: cadastro → liberação → convite → aceite. Rotina diária nas fases 2 e 3 |

## 8. Decisões que valem rever no futuro

- API oficial do WhatsApp, se o envio automático virar necessidade.
- Login de imobiliária.
- Planos por usuário, se aparecer escritório com mais funcionárias.
- Mover o banco para infraestrutura própria, se o custo do Supabase pesar.
