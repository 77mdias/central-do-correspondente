# Registro de decisões

Decisões tomadas em 13/11/2026 a partir do Briefing e da Documentação do Produto (03/11/2026). Quando uma decisão daqui contradiz aqueles documentos, **vale esta**.

Formato: cada decisão tem código (D-xx), o que foi decidido e por quê.

---

## Produto e negócio

**D-01 · Nome:** o sistema se chama **Central do Correspondente**. Repositório: `central-do-correspondente`. Nada de "Caixa" no nome (marca registrada).

**D-02 · Sociedade:** o desenvolvedor é dono do código; William cuida de negócios e vendas; a venda sai pelo CNPJ do William.

**D-03 · Multi-escritório:** um único sistema atende vários correspondentes. Cada escritório é uma conta isolada; nenhum dado cruza contas.

**D-04 · Planos e preço:** dois planos por escritório (revisto em 13/11/2026; antes era um plano único de R$ 99,00 com tudo incluído).

- **Simples — R$ 149,00/mês** (R$ 99,00 até 16/12/2026; D-44): só o gestor (1 login). Ele cadastra corretores como origem dos clientes, vê o ranking e manda mensagem pelo WhatsApp, mas os corretores não têm login.
- **Com corretores — R$ 250,00/mês** (R$ 149,00 até 16/12/2026; D-44): 1 gestor, 1 funcionária e corretores ilimitados com acesso ao portal.

Não há segunda funcionária na v1 (bloqueado, sem adicional pago).

**D-05 · O app não cobra ninguém em nome da correspondente:** é só organização de processos. A única cobrança é a assinatura que a correspondente paga a nós.

**D-06 · Gateway:** **Asaas**, assinatura recorrente (o William já tem conta). Status do pagamento chega por webhook.

**D-07 · Sem teste grátis:** a venda é feita pelo William em conversa direta, e a demonstração substitui o teste. A conta ativa no primeiro pagamento. Para cortesias (ex.: as 2 correspondentes que já usam o protótipo), o painel do sistema define à mão o plano e o campo "ativa até".

**D-08 · Inadimplência:** 7 dias de tolerância depois do vencimento; em seguida a conta fica **somente leitura** até pagar. Nada é apagado por falta de pagamento.

## Acesso e perfis

**D-09 · Perfis:** gestor, funcionária e corretor. O Briefing (que pede perfis) vale sobre a Documentação (que os punha fora do escopo).

**D-10 · Funcionária (plano Com corretores):** vê e edita tudo, inclusive valor do imóvel e valor financiado, mas **não vê** percentual, remuneração, remuneração recebida nem a tela VGV e comissões. Pode cadastrar corretores e enviar convites a eles.

**D-11 · Portal do corretor entra na v1, no plano Com corretores:** o corretor tem login próprio e vê só os clientes vinculados a ele. Pode **acompanhar e anexar documentos**. Não cadastra cliente, não edita a ficha, não remove anexo.

**D-12 · Valores para o corretor:** vê etapa, documentos pendentes, valor do imóvel e valor do financiamento. **Nunca** vê percentual nem comissão.

**D-13 · Imobiliária:** é só um campo no cadastro do corretor. Sem login de imobiliária na v1.

**D-14 · Corretor em vários escritórios:** o mesmo e-mail pode estar ligado a várias contas; ao entrar, ele escolhe qual escritório ver. Cada escritório só enxerga os próprios dados.

**D-15 · Acesso por convite:** gestor (ou funcionária, para corretores) cadastra a pessoa → o app envia um link por e-mail (token só com o hash no banco, validade de 7 dias) → a pessoa cria a própria senha. Todos entram com e-mail e senha, com recuperação de senha.

## Regras de negócio

**D-16 · Regras RN-01 a RN-10 mantidas** exatamente como na Documentação.

**D-17 · Data de assinatura alterada:** mudar a data **não** muda o percentual congelado. Apagar a data **apaga** o percentual congelado; ao gravar de novo, congela o percentual vigente naquele momento. As duas ações vão para o histórico.

**D-18 · Contrato cancelado:** sai do VGV contratado (RN-05) e do pipeline (RN-02). Já estava nos documentos; registrado aqui para não haver dúvida.

**D-19 · Checklist único:** os 12 documentos são os mesmos para todas as modalidades. O requisito RF-25 (checklist por modalidade) **sai do escopo**.

**D-20 · Sem limites artificiais:** o histórico do cliente (antes 80 entradas) e o histórico do percentual (antes 30) ficam completos. O histórico também serve de trilha de auditoria.

## Dados, LGPD e operação

**D-21 · Prazo dos anexos:** os arquivos são apagados **30 dias depois da data de assinatura**. Processos cancelados sem assinatura: 30 dias depois do cancelamento. A ficha do cliente (dados e histórico) permanece. O app avisa antes de apagar para dar tempo de baixar. Justificativa: após a assinatura os documentos já ficam com a Caixa.

**D-22 · Compartilhamento com o corretor:** o termo de uso e a política de privacidade informam que os dados e documentos do cliente são compartilhados com o corretor que o indicou.

**D-23 · Lembretes:** notificação no celular por **Web Push** (app instalado como PWA) e **e-mail diário** de reserva. No iPhone o push só funciona com o app adicionado à tela de início.

**D-24 · Migração:** as correspondentes atuais criam contas novas; um importador lê o JSON exportado do protótipo e carrega os dados na conta nova (fase 2).

## Técnica

**D-25 · Banco e arquivos:** Postgres gerenciado e Storage privado no Supabase, região São Paulo, **só como hospedagem**: o login fica fora do Supabase (D-31) e não usamos o Realtime (D-32). Plano pago em produção (o gratuito pausa por inatividade e não tem backup diário). *Revista em 15/11/2026; antes incluía Supabase Auth e Realtime.* *Em 22/11/2026 descobriu-se que o primeiro projeto (`tlpumcurfxwmalkarpjt`) tinha sido criado em `us-west-2` (Oregon); ainda sem dados reais, foi substituído por um projeto novo em `sa-east-1` (`uxxpbjfshtwgdtcuhrbc`), com Hyperdrive novos.*

**D-26 · Hospedagem:** **Cloudflare Workers**, não Vercel (o plano gratuito da Vercel não permite uso comercial).

**D-27 · Front-end sem Next.js:** **React + Vite (SPA)**. Next.js na Cloudflare depende de adaptador (a própria Cloudflare hoje recomenda o vinext em vez do OpenNext para apps novos), e o app não ganha nada com renderização no servidor: fica atrás de login, não precisa de SEO, e quem protege os dados é a RLS do banco. As partes de servidor (webhook, convites, links de download, push, rotinas) ficam num Worker. A página de venda é um site estático à parte.

**D-28 · Regras no banco:** regras que garantem integridade (congelar percentual, data automática de assinatura, documento recebido ao anexar, histórico de etapa) ficam em **gatilhos no Postgres**, para valerem não importa quem grava. Cálculos de remuneração ficam em views restritas ao gestor.

**D-29 · Download só pelo Worker:** o usuário não lê o bucket direto. O link temporário é gerado por um endpoint que confere a permissão e grava na auditoria quem baixou.

**D-30 · Troca de plano** (decidido em 14/11/2026): a troca vale **na hora** nos dois sentidos. Subir para Com corretores libera funcionária e corretores na hora; voltar para o Simples desativa os dois na hora (nada é apagado). O valor novo só entra **a partir da próxima fatura**, sem cobrar nem devolver diferença.

**D-31 · Login com Better Auth** (15/11/2026, decisão do Jean): Better Auth 1.7.16, e-mail e senha com e-mail confirmado, no lugar do Supabase Auth. Sem o plugin `organization`: escritórios (`contas`), `membros` e `convites` são tabelas nossas, no padrão do AtelieSys.

**D-32 · Worker como API inteira** (15/11/2026, decisão do Jean): o navegador só fala com `/api`. Toda rota de domínio roda como `app_user` com o usuário da sessão em `set_config`, e a RLS do Postgres decide. Sem Realtime: as listas atualizam ao voltar para a aba, depois de gravar e a cada 30 s (muda RNF-03).

**D-33 · Cadastro aberto já na fase 1** (15/11/2026, decisão do Jean): tela "Criar escritório" com plano, CPF/CNPJ e aceite dos termos. A conta nasce `pendente` (somente leitura) até ser liberada com `pnpm conta:liberar`, enquanto não existem o Asaas e o painel do sistema.

**D-34 · Dinheiro em centavos:** valores em `bigint` com sufixo `_centavos`, como no padrão dos projetos 77. Percentual continua `numeric(6,3)`; remuneração arredonda para centavos inteiros.

**D-35 · Segredos no CriptEnv:** nenhum `.env` com valores no disco. No container de desenvolvimento os segredos chegam por `criptenv run`; testes e CI usam valores fixos de desenvolvimento. Ver [SEGREDOS.md](SEGREDOS.md).

**D-36 · Deploy pela integração da Cloudflare com o GitHub** (19/11/2026; o meio de publicação mudou na D-42): o Worker `central-do-correspondente` é publicado pelo Workers Builds a cada push na `main`, com a variável de build `CLOUDFLARE_ENV=production` (com o plugin do Vite o ambiente é escolhido no build, não com `--env`). Endereço: https://central-correspondente.wdias.tech (domínio ligado ao Worker pelo painel, 19/11/2026; fecha a P-09). O endereço `workers.dev` ficou no ar até a fase 4; desde o achado T-1 (10/12/2026) o ambiente `production` declara `"workers_dev": false` e `"preview_urls": false`, para a regra de rate limit da zona valer em todo pedido (desligar só pelo painel volta no deploy). **Prévias de PR desligadas**: usariam os mesmos Hyperdrive, ou seja, código não revisado no banco de produção; os PRs são testados pelo CI do GitHub. O deploy exige `BETTER_AUTH_SECRET` e a chave de e-mail (`secrets.required`; hoje `EMAIL_API_KEY`, D-38), porque sem o primeiro o Better Auth assina as sessões com uma chave padrão conhecida.

**D-37 · Supabase fechado para a API dele** (19/11/2026): o Supabase dá por padrão ao papel `anon` (chave pública) acesso ao schema `public`, o que deixaria as tabelas do Better Auth legíveis. Em produção: `revoke usage on schema public from anon, authenticated`, privilégios padrão revogados e a Data API desligada. Os Hyperdrive (`cc-db-app` e `cc-db-system`) ficam **sem cache**: o acesso depende da sessão de cada pedido, e uma resposta guardada poderia ir para quem não deveria. SQL em [SEGREDOS.md](SEGREDOS.md).

**D-38 · E-mail pela Resend** (19/11/2026, fecha a P-08): o Worker envia pela API HTTP da Resend quando existe o segredo `EMAIL_API_KEY`; sem ele (desenvolvimento, testes e e2e), pela API do Mailpit. Só texto, sem HTML. Remetente: `nao-responda@central-correspondente.wdias.tech`, subdomínio do app verificado na Resend (22/11/2026), para a reputação de envio não se misturar com a do `wdias.tech`.

**D-39 · Cobrança só com "Enviou?"** (22/11/2026, fecha a P-02): ao voltar do WhatsApp (ou depois de copiar a mensagem), o app pergunta "Enviou a cobrança para Fulano?" e só registra a cobrança (RN-13) se a resposta for sim. Sem resposta, o cliente fica com "Cobrança aberta" em Cobrar hoje. Detalhe na spec da fase 2, seção 9.

**D-40 · Dados do protótipo por "Exportar JSON"** (22/11/2026, fecha a P-11): o protótipo ganha um botão que baixa os dados dele num JSON (`formato: "central-prototipo"`, `versao: 1`), republicado no mesmo Artifact para manter o banco. O importador do app (RF-90) lê esse arquivo, numa conta vazia, uma vez só. Uma cópia do protótipo é um escritório: os clientes de escritórios diferentes nunca se misturam, e o banco recusa importar a mesma cópia (`origem`) em duas contas. Os anexos não migram: são reenviados à mão. Detalhe na spec da fase 2, seção 10.

**D-41 · O que o corretor vê do histórico** (24/11/2026, fecha a P-03): no portal, o corretor vê só as mudanças de etapa e os anexos dos próprios clientes. Observações, notas e cobranças ficam internas do escritório. A RLS (`historico_ler`) já aplica essa regra desde a fase 1.

**D-42 · Deploy automático pelo GitHub Actions, com as migrations antes do código** (15/12/2026, substitui o Workers Builds da D-36): a cada push na `main`, o job `deploy` do `.github/workflows/ci.yml` espera `app` e `db` verdes, roda `pnpm db:migrate` na produção, faz o build e publica com `wrangler deploy` (o token da Cloudflare só nesse passo) e só fica verde com `/api/saude` = 200. Motivo: em 10/12/2026 o Workers Builds publicou o código da fase 4 antes das migrations e a produção ficou com 500 até 15/12. O Workers Builds fica desligado (*Disable builds*). Os segredos (`DATABASE_URL_OWNER`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) ficam no *environment* `production` do GitHub, liberado só para a `main`, e entram só no passo que os usa; as actions ficam fixadas por SHA. **Migration só acrescenta:** apagar, renomear ou trocar tipo vem num PR seguinte, quando o código no ar já não usa; o deploy recusa migration pendente com `drop table`/`drop column`/`drop view`/`truncate`/`delete from`/`rename`/troca de tipo na parte `migrate:up` sem a linha `-- destrutiva: aprovada` (`scripts/migrations-destrutivas.ts`). O E2E completo roda de madrugada (3h de Brasília) e sob demanda, não mais em cada PR.

**D-43 · Fornecedor e termos v2** (15/12/2026, fecha a P-12 e a parte de quem vende da P-10): a assinatura é vendida pelo MEI dos sócios, **61.750.284 WILLIAM HENRIQUE MOREIRA DIAS**, CNPJ 61.750.284/0001-28, com sede em Presidente Prudente/SP (atividade conferida pelo contador; conta Asaas de produção nesse CNPJ). Os Termos de Uso e a Política de Privacidade passam à versão `2026-12-v2`, aprovada pelos sócios, e todos aceitam de novo no próximo acesso. Na publicação, sem cláusula de limite de responsabilidade (não houve revisão de advogado, e contra consumidor o CDC tende a anular); nota fiscal a pedido, pelo e-mail de suporte. A política promete registro de acesso por 6 meses (Marco Civil, art. 15), feito pela tabela `registros_acesso`; depois da exclusão da conta, o registro fica sem vínculo com e-mail ou escritório (aceito pelo Jean: menos dado pessoal guardado). Contato de suporte e privacidade: central@77mdevseven.tech. Dados do fornecedor em `src/regras/fornecedor.ts`; com eles publicados, a venda abre e a API de produção do Asaas cobra.

**D-44 · Preços novos e pagamento sem boleto** (17/12/2026, decisão do Jean): Simples passa a **R$ 149,00/mês** e Com corretores a **R$ 250,00/mês** (antes R$ 99 e R$ 149); a fonte única é `PLANOS` (`src/regras/planos.ts`). Pagamento só por **cartão ou Pix**: o teste no sandbox mostrou que o Asaas recusa o estorno de boleto quando o cliente não tem celular cadastrado ("o seu cliente não possui um celular válido"), e o app não guarda telefone (decisão de privacidade da fase 4). O boleto sai **pelo próprio app**: antes de pagar, o gestor escolhe cartão ou Pix e a assinatura nasce no Asaas com essa forma (`billingType` `CREDIT_CARD` ou `PIX`, nunca `UNDEFINED`, que ofereceria boleto na fatura); escolher de novo troca a forma da assinatura e da fatura em aberto. Não foi achada na documentação do Asaas uma opção do painel para tirar o boleto da conta inteira. Termos e política passam à versão `2026-12-v3`, com novo aceite. Nenhuma assinatura real existia com os preços antigos. Todo estorno pedido pela API fica no Asaas aguardando autorização de ação crítica no painel (token): a cada desistência, um sócio aprova o estorno no painel do Asaas, senão o dinheiro não volta. Antes do deploy, nenhuma assinatura criada com o preço antigo pode ficar pendente no Asaas: ela seria reaproveitada no pagamento, com o valor antigo abaixo do menor plano (pagamento marcado como suspeito).

**D-45 · Fluxo de entrada, lembrete e código** (17/12/2026, decisões do Jean; fecha a P-04 e a P-06 e parte da P-10): o fluxo da correspondente nova é o que está no ar: página de venda → plano → cadastro → pagamento no Asaas (cartão ou Pix) → conta ativa. O lembrete diário de cobranças (push e e-mail) sai às **8h de Brasília** (cron 11h UTC) e entra agora, sem esperar a primeira venda, com as condições do parecer de segurança (botão de desligar, link de descadastro no e-mail, só a quantidade de cobranças). O código do sistema é de **Jean Carlos Moreira Dias**, que o escreveu e desenvolveu; a divisão da receita e a regra de saída entre os sócios continuam abertas (P-10). Nota fiscal: emitida à mão a cada pedido no começo; a emissão automática do Asaas fica para depois.

**D-46 · Confirmar o e-mail já entra no app, só no navegador do cadastro** (17/12/2026, pedido do Jean; muda a spec da fase 1, que pedia "sem login automático ao confirmar"): o cadastro marca o navegador com um cookie assinado (`better-auth.cadastro`, 1 h como o link, id do usuário). Quem abre o link de confirmação nesse navegador sai com a sessão aberta e a tela Entrar segue para o app. Em outro navegador (celular, outro computador) o e-mail só é confirmado e a pessoa entra com a senha, como antes. O login automático do próprio Better Auth não foi ligado porque vale para qualquer navegador: quem cadastrasse o e-mail de outra pessoa, sabendo a senha, a deixaria usando uma conta que ele também acessa. A marca sai também no cadastro com e-mail já existente (com o id fictício do Better Auth), para a resposta não revelar quem tem conta. Risco aceito: num computador compartilhado, quem cadastrar o e-mail de outra pessoa e a deixar confirmar no mesmo navegador dentro de 1 h ainda consegue o pré-sequestro; conta com segundo fator nunca entra por esse caminho. Os e-mails do app passam a sair em HTML (logo, título e botão) junto do texto puro (`worker/emails.ts`).

---

## Pendências

| # | Pendência | Proposta atual | Quem decide |
|---|---|---|---|
| ~~P-01~~ | ~~Nomes dos 12 documentos~~ | Resolvida: copiados do protótipo (22/11/2026), lista em [MODELO-DE-DADOS.md](MODELO-DE-DADOS.md) (`tipos_documento`) | — |
| ~~P-02~~ | ~~Confirmação de envio do WhatsApp~~ | Resolvida: D-39 | — |
| ~~P-03~~ | ~~Corretor vê o histórico do cliente?~~ | Resolvida: D-41 | — |
| ~~P-04~~ | ~~Como a correspondente nova se cadastra~~ | Resolvida: D-45 | — |
| ~~P-05~~ | ~~Formas de pagamento aceitas no Asaas~~ | Resolvida: cartão e Pix, sem boleto (D-44) | — |
| ~~P-06~~ | ~~Horário do lembrete diário~~ | Resolvida: D-45 | — |
| ~~P-07~~ | ~~Quantos dias antes de apagar anexos avisar~~ | Resolvida: 5 dias (confirmado pelo Jean em 22/11/2026) | — |
| ~~P-08~~ | ~~Provedor de e-mail~~ | Resolvida: Resend (D-38) | — |
| ~~P-09~~ | ~~Domínio do app~~ | Resolvida: `central-correspondente.wdias.tech` (D-36) | — |
| P-10 | Acordo por escrito entre os sócios (código, receita, saída) | Quem vende: o MEI (D-43). Código: de Jean Carlos Moreira Dias, que o escreveu (D-45). Faltam receita e saída | Sócios |
| ~~P-12~~ | ~~Texto real dos termos de uso e da política de privacidade (RF-67)~~ | Resolvida: D-43 | — |
| ~~P-11~~ | ~~Como tirar os dados do protótipo para o importador (D-24): o protótipo não tem botão de exportar; os dados ficam no banco compartilhado do Artifact e os anexos no armazenamento de arquivos dele~~ | Resolvida: D-40 | — |
