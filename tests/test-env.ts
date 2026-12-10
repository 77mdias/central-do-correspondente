// Valores fixos de desenvolvimento para testes e CI (não são segredos). Postgres do compose na porta 5435.
import type { Env } from "../worker/env";

// PG_PORTA_TESTE: só quando outro worktree já ocupa a 5435 e o Postgres deste sobe em outra porta do host.
const porta = process.env.PG_PORTA_TESTE ?? "5435";
const pg = (papel: string, banco: string) => `postgres://${papel}:${papel}@localhost:${porta}/${banco}`;
const hd = (connectionString: string) => ({ connectionString }) as unknown as Hyperdrive;

export const URL_OWNER_TEST = `postgres://postgres:postgres@localhost:${porta}/cc_test?sslmode=disable`;
export const URL_OWNER_E2E = `postgres://postgres:postgres@localhost:${porta}/cc_e2e?sslmode=disable`;

export const TEST_ENV = {
  DB_APP: hd(pg("app_user", "cc_test")),
  DB_SYSTEM: hd(pg("app_system", "cc_test")),
  APP_URL: "http://localhost:3002",
  BETTER_AUTH_SECRET: "segredo-fixo-de-teste-com-mais-de-32-caracteres",
  EMAIL_API_URL: "http://localhost:8028/api/v1/send",
  EMAIL_REMETENTE: "Central do Correspondente <nao-responda@localhost>",
  // s3mock do compose (no CI, serviço do job); chaves quaisquer
  S3_ENDPOINT: "http://localhost:9093",
  S3_REGIAO: "us-east-1",
  S3_BUCKET: "documentos",
  S3_ACCESS_KEY_ID: "teste",
  S3_SECRET_ACCESS_KEY: "teste-segredo",
  // testes não chamam o Asaas nem mandam push de verdade: a API é um dublê (tests/worker/asaas-falso.ts)
  ASAAS_API_URL: "https://api-sandbox.asaas.com/v3",
  ASAAS_API_KEY: "chave-sandbox-de-teste",
  ASAAS_WEBHOOK_TOKEN: "token-do-webhook-de-teste-com-mais-de-32-caracteres",
  VAPID_PUBLIC_KEY: "",
  VAPID_SUBJECT: "mailto:nao-responda@localhost",
} satisfies Omit<Env, "ASSETS">;

export const E2E_ENV = {
  CLOUDFLARE_ENV: "e2e",
  CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB_APP: pg("app_user", "cc_e2e"),
  CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB_SYSTEM: pg("app_system", "cc_e2e"),
  DATABASE_URL_OWNER: URL_OWNER_E2E,
  BETTER_AUTH_SECRET: TEST_ENV.BETTER_AUTH_SECRET,
  EMAIL_API_URL: TEST_ENV.EMAIL_API_URL,
  S3_ACCESS_KEY_ID: TEST_ENV.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: TEST_ENV.S3_SECRET_ACCESS_KEY,
};
