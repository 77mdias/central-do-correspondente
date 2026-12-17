# Segredos (CriptEnv) e ambiente de desenvolvimento

Nenhum `.env` ou `.dev.vars` com valores no disco (D-35). Os segredos ficam cifrados no CriptEnv e só existem em texto claro na memória do processo do app, dentro do container. O padrão é o mesmo do `~/projects/ateliesys` (`docs/SEGREDOS.md` de lá).

## Primeira configuração (uma vez por máquina)

1. Criar o projeto `central-do-correspondente` no CriptEnv, com o ambiente `development`. Já existe: ID `ba29641d-0d7d-4505-8413-3f4e3ac1c18f`, que é o padrão de `CRIPTENV_PROJECT` em `compose.app.yaml` (o ID não é segredo).
2. Gravar as variáveis do ambiente `development` (tabela abaixo).
3. Criar a API key só de leitura presa ao ambiente e guardar as credenciais no chaveiro do sistema (o `secret-tool` pede o valor sem mostrar). O `api-keys create` só aceita o ID do projeto, não o nome:

```bash
criptenv api-keys create -p ba29641d-0d7d-4505-8413-3f4e3ac1c18f -n docker-dev -s read:secrets --env development
secret-tool store --label='CriptEnv central-do-correspondente api-key' service criptenv project central-do-correspondente item api-key
secret-tool store --label='CriptEnv central-do-correspondente vault-password' service criptenv project central-do-correspondente item vault-password
```

**Guarde também a senha do cofre no seu gerenciador de senhas**: sem ela ninguém lê os segredos.

### Ambiente `development`

As URLs apontam para a rede do compose (`postgres`, `mailpit`).

| Variável | Valor de desenvolvimento |
|---|---|
| `BETTER_AUTH_SECRET` | gerar com `openssl rand -base64 32` |
| `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB_APP` | `postgres://app_user:app_user@postgres:5432/central` |
| `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB_SYSTEM` | `postgres://app_system:app_system@postgres:5432/central` |
| `DATABASE_URL_OWNER` | `postgres://postgres:postgres@postgres:5432/central?sslmode=disable` |
| `EMAIL_API_URL` | `http://mailpit:8025/api/v1/send` |
| `ASAAS_API_KEY` | chave da conta de **sandbox** do Asaas (*sandbox.asaas.com → Integrações → Chave de API*); nunca a de produção |
| `ASAAS_WEBHOOK_TOKEN` | `openssl rand -hex 32`, diferente do de produção; o mesmo valor vai no webhook do sandbox, se houver |

## Como o Worker local recebe os valores

Conferido em 15/11/2026 com wrangler 4.162.0 e `@cloudflare/vite-plugin` 1.69.1:

- **Segredos:** `secrets.required` no `wrangler.jsonc` faz o `vite dev` ler `BETTER_AUTH_SECRET`, `EMAIL_API_URL`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `ASAAS_API_KEY` e `ASAAS_WEBHOOK_TOKEN` do `process.env` (segredo fora da lista não chega ao Worker) (log: "Using secrets defined in process.env"). Sem `.dev.vars`.
- **Banco:** o Hyperdrive local usa `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_<BINDING>` (`DB_APP`, `DB_SYSTEM`). Sem essa variável, o `vite dev` não sobe.
- Os valores não secretos (`APP_URL`, `EMAIL_REMETENTE`) ficam em `vars` no `wrangler.jsonc`.

```
chaveiro ─► docker/compose.sh ─► Docker secrets (/run/secrets) ─► docker/entrypoint.sh
                                                     criptenv run -e development -p <projeto> -- <comando>
```

## Comandos

| Para | Comando |
|---|---|
| Subir tudo (Postgres, Mailpit, s3mock e app com hot reload) | `pnpm docker:up` (foreground, Compose Watch) |
| Subir em segundo plano (sem sincronizar edições) | `pnpm docker:dev` |
| Parar | `pnpm docker:down` |
| Rodar um comando com os segredos | `pnpm docker:exec pnpm db:migrate` |
| Ver os logs do app | `pnpm docker:logs` |
| Só os serviços de apoio, para testes no host | `docker compose up -d postgres mailpit` |

Endereços locais: app em `http://localhost:3002`, Mailpit em `http://localhost:8028`, Postgres em `localhost:5435`, s3mock em `localhost:9093`.

## Testes

Os testes rodam no host e não precisam do CriptEnv: usam os valores fixos de `tests/test-env.ts` (os mesmos do CI), contra o Postgres e o Mailpit do compose. Os papéis `app_user` e `app_system` e os bancos `cc_test` e `cc_e2e` nascem em `docker/postgres/init/01-papeis.sql`, que só roda quando o volume do Postgres é criado; se o volume já existia, rode o arquivo com `psql`.

## Produção (a partir da fase 3)

Os papéis `app_user` e `app_system` são criados à mão no Supabase, com senhas fortes, antes da primeira migration (as migrations dão grants a eles). No SQL Editor do Supabase (projeto `uxxpbjfshtwgdtcuhrbc`, em São Paulo, feito em 22/11/2026; o primeiro projeto, `tlpumcurfxwmalkarpjt`, tinha sido criado por engano em `us-west-2` e foi substituído, ver D-25), com senhas de `openssl rand -hex 32` e o snippet apagado depois:

```sql
create role app_user   login password '...' nobypassrls;
create role app_system login password '...' bypassrls;
-- D-37: fechar o schema public para a API do Supabase (desligar também a Data API no painel)
revoke usage on schema public from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;
```

As migrations vão por `pnpm db:migrate` com o `DATABASE_URL_OWNER` de produção (Session pooler).

As strings de conexão usam a *Direct connection* (`db.uxxpbjfshtwgdtcuhrbc.supabase.co:5432`, banco `postgres`), trocando só usuário e senha. Pelo *Session pooler*, o usuário vira `app_user.uxxpbjfshtwgdtcuhrbc`; o pooler de transação (6543) não serve. Os segredos de produção ficam no ambiente `production` do CriptEnv e vão para o Worker como segredos da Cloudflare. As conexões do Worker usam dois Hyperdrive (`DB_APP` e `DB_SYSTEM`), cada um com o papel dele.

### Ambiente `production`

Os valores secretos (os quatro primeiros e o último, porque as strings de conexão levam senha) ficam no CriptEnv; a coluna "Onde" diz para onde cada um vai.

| Variável | Onde | Valor de produção |
|---|---|---|
| `BETTER_AUTH_SECRET` | segredo do Worker | novo, gerado com `openssl rand -base64 32` (nunca o de desenvolvimento). Também cifra o segredo TOTP e os códigos de recuperação do segundo fator: trocá-lo invalida os dois, e cada administrador do sistema cadastra o segundo fator de novo (com a conexão de dono, `delete from "twoFactor"; update "user" set "twoFactorEnabled" = false;` antes, senão o login pede um código que não confere mais) |
| `EMAIL_API_KEY` | segredo do Worker | chave de API da Resend (D-38), com permissão só de envio. Com ela, o Worker envia pela Resend e ignora `EMAIL_API_URL` |
| `DB_APP` | Hyperdrive | string de conexão do Supabase com o papel `app_user` |
| `DB_SYSTEM` | Hyperdrive | string de conexão do Supabase com o papel `app_system` |
| `APP_URL` | `vars` do `wrangler.jsonc` | domínio real com `https://` (base do Better Auth) |
| `EMAIL_REMETENTE` | `vars` do `wrangler.jsonc` | `Central do Correspondente <nao-responda@…>`, com o domínio verificado no provedor |
| `S3_ENDPOINT` | `vars` do `wrangler.jsonc` | `https://uxxpbjfshtwgdtcuhrbc.storage.supabase.co/storage/v1/s3` |
| `S3_REGIAO` | `vars` do `wrangler.jsonc` | a região do projeto no Supabase: `sa-east-1` (ver *Storage → S3 Connection*) |
| `S3_BUCKET` | `vars` do `wrangler.jsonc` | `documentos` |
| `S3_ACCESS_KEY_ID` · `S3_SECRET_ACCESS_KEY` | segredos do Worker | chave S3 do Supabase (*Storage → S3 Connection → New access key*). Ela dá acesso ao Storage inteiro: fica só no Worker |
| `DATABASE_URL_OWNER` | CriptEnv e o *environment* `production` do GitHub (D-42), nunca no Worker | conexão do papel `postgres` do Supabase pelo **Session pooler** (`postgres.uxxpbjfshtwgdtcuhrbc@aws-…-sa-east-1.pooler.supabase.com:5432`), para `pnpm db:migrate` e `pnpm conta:liberar`. A *Direct connection* só responde por IPv6 e falha ("network is unreachable") em rede sem IPv6 |
| `CLOUDFLARE_API_TOKEN` · `CLOUDFLARE_ACCOUNT_ID` | só no *environment* `production` do GitHub (D-42) | token **customizado**, só desta conta, só com *Account › Workers Scripts › Edit* (o `wrangler.jsonc` não declara `routes`), validade de 6 a 12 meses; acrescentar *Hyperdrive › Read* ou *Account Settings › Read* só se o deploy pedir. Vale tanto quanto o `DATABASE_URL_OWNER`: um Worker publicado com ele lê o banco pelo Hyperdrive `app_system`. O id da conta fica em *Workers & Pages* (coluna da direita) |
| `ASAAS_API_URL` | `vars` do `wrangler.jsonc` | `https://api.asaas.com/v3` (fora da produção: `https://api-sandbox.asaas.com/v3`) |
| `ASAAS_API_KEY` | segredo do Worker (fase 4) | chave da conta Asaas do CNPJ fornecedor (P-10); no `development`, a chave do sandbox. Nunca a mesma nos dois |
| `ASAAS_WEBHOOK_TOKEN` | segredo do Worker (fase 4) | `openssl rand -hex 32`, um valor só da produção e outro só do sandbox; o mesmo valor vai no painel do Asaas, no cadastro do webhook |
| `VAPID_PUBLIC_KEY` · `VAPID_SUBJECT` | `vars` do `wrangler.jsonc` | chave pública do par VAPID de produção (vazia até o par ser gerado) e `mailto:` do remetente |
| `VAPID_PRIVATE_KEY` | segredo do Worker (fase 4) | chave privada do par VAPID de produção, o componente `d` em base64url (o de desenvolvimento é outro par). Gerar com `pnpm vapid:gerar`, no seu terminal: a pública vai em `VAPID_PUBLIC_KEY` (`vars`), a privada no painel do Worker e no CriptEnv. Trocar o par obriga cada aparelho a ativar o push de novo |

Para levar os valores ao Cloudflare:

```bash
npx wrangler hyperdrive create cc-db-app-sp --connection-string="<string do app_user>" --caching-disabled
npx wrangler hyperdrive create cc-db-system-sp --connection-string="<string do app_system>" --caching-disabled
npx wrangler secret put BETTER_AUTH_SECRET --name central-do-correspondente
npx wrangler secret put EMAIL_API_KEY --name central-do-correspondente
```

Antes do primeiro deploy:

- **Bloco de produção.** `env.production` no `wrangler.jsonc` já tem os ids reais do Hyperdrive (`cc-db-app-sp` e `cc-db-system-sp`, do projeto de São Paulo, cache desligado). Com o plugin da Cloudflare no Vite, o ambiente é escolhido no build (`CLOUDFLARE_ENV`), não com `--env`: o deploy é `pnpm deploy:producao` na mão (só em emergência); normalmente quem publica é o job `deploy` do CI a cada push na `main`, depois do `pnpm db:migrate` (D-42). O Worker de produção se chama `central-do-correspondente` (https://central-correspondente.wdias.tech); o nome de topo é `central-do-correspondente-local`, para um deploy sem `CLOUDFLARE_ENV` não sobrescrever produção. O bloco exige `BETTER_AUTH_SECRET` e `EMAIL_API_KEY` (`secrets.required`): sem eles o deploy falha. Os dois ficam no painel do Worker (*Settings → Variables and Secrets*, tipo *Secret*). Num Worker novo, o primeiro deploy precisa de `--secrets-file` ou de tirar a linha temporariamente.
- **E-mail.** Enviado pela Resend (D-38), do remetente `nao-responda@central-correspondente.wdias.tech`. O subdomínio `central-correspondente.wdias.tech` precisa estar **verificado** na Resend (*Domains*, região São Paulo), com os registros DKIM (`resend._domainkey.central-correspondente`), SPF e MX de retorno (`send.central-correspondente`) na zona `wdias.tech` da Cloudflare; sem isso a Resend recusa o envio com HTTP 403 e ninguém recebe confirmação de cadastro nem convite. O subdomínio separa a reputação de envio do app da do `wdias.tech`. O remetente de teste da Resend (`onboarding@resend.dev`) só entrega para o dono da conta e não é mais usado.
- **Fase 4 (Asaas e Web Push).** `ASAAS_API_KEY` e `ASAAS_WEBHOOK_TOKEN` estão em `secrets.required` do bloco de produção desde a D-43 (gravados no Worker e no CriptEnv em 2026-12-15). `VAPID_PRIVATE_KEY` entrou em 2026-12-17 (D-45, par gerado pelo Jean). O que segue vale para segredos novos: ordem obrigatória, primeiro gravar o segredo no Worker (`npx wrangler secret put <NOME> --name central-do-correspondente`) e no CriptEnv, depois o merge que põe o nome em `secrets.required`. Ao contrário, o Workers Builds falha o deploy e a `main` trava. Os testes e o CI não chamam o Asaas nem mandam push: usam os valores fixos de `tests/test-env.ts`. As credenciais do S3 (anexos) já existem desde a fase 2 (tabela acima).
- **Logs.** A produção tem Workers Logs ligados (`observability` no `wrangler.jsonc`), sem a query string dos endereços. O que o Worker registra passa por `worker/log.ts`, que tira os dados pessoais. Roteiro de leitura em [USO-REAL.md](USO-REAL.md) §3.

## Anexos (fase 2)

Antes do merge que leva os anexos para produção:
1. No Supabase, em *Storage*, criar o bucket `documentos` como **privado** (sem acesso público).
2. Em *Storage → S3 Connection*, criar uma chave de acesso e gravar `S3_ACCESS_KEY_ID` e `S3_SECRET_ACCESS_KEY` como segredos do Worker e no CriptEnv (`production`).
3. No ambiente `development` do CriptEnv, os valores do s3mock: endpoint `http://s3:9090` dentro do compose (`http://localhost:9093` no host), região `us-east-1`, bucket `documentos` e chaves quaisquer. Os testes usam os valores fixos de `tests/test-env.ts`.


## Deploy automático (D-42)

O job `deploy` do `.github/workflows/ci.yml` usa o *environment* `production` do GitHub. Configuração, uma vez, em *Settings → Environments → New environment* (`production`):

1. *Deployment branches and tags*: **Selected branches and tags**, só `main`. Assim um PR ou outro branch nunca recebe esses segredos.
2. *Environment secrets*: `DATABASE_URL_OWNER` (o mesmo do CriptEnv de produção), `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` (tabela acima).
3. Na Cloudflare: *Workers & Pages → central-do-correspondente → Settings → Builds → Disable builds*, senão os dois publicam.

4. Revogar o token que o Workers Builds criou (*central-do-correspondente build token*) e trocar a senha do `postgres` no Supabase ao gravá-la no GitHub, com uma senha só alfanumérica (o GitHub só mascara o valor inteiro do segredo; o Hyperdrive usa os papéis `app_user` e `app_system`, então o app não é afetado).
5. Ruleset na `main`: exigir PR (0 aprovações), exigir os checks `app` e `db`, bloquear force push e exclusão. Em *Settings → Actions*: permissões do workflow só leitura e sem "Allow GitHub Actions to create and approve pull requests".

O repositório é público: o log do Actions também é. O GitHub mascara os segredos, e nenhum passo imprime a conexão. As actions estão fixadas por SHA.
