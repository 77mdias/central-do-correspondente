import { readdirSync } from "node:fs";
import { criarApp, ULTIMA_MIGRATION } from "../../worker/app";
import { poolOwner } from "../db/ajudantes";
import { TEST_ENV } from "../test-env";
import { ctxDeTeste } from "./ajudantes";

const saude = () => criarApp().request("/api/saude", {}, TEST_ENV, ctxDeTeste);

test("ULTIMA_MIGRATION é o último arquivo de db/migrations", () => {
  const ultima = readdirSync("db/migrations").filter((f) => f.endsWith(".sql")).sort().at(-1);
  expect(ultima?.split("_")[0]).toBe(ULTIMA_MIGRATION);
});

test("GET /api/saude responde ok com o banco em dia", async () => {
  const r = await saude();
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true });
});

test("GET /api/saude responde 503 migrations_pendentes sem a última migration no banco", async () => {
  await poolOwner.query("update schema_migrations set version = $1 where version = $2", ["00000000000000", ULTIMA_MIGRATION]);
  try {
    const r = await saude();
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ ok: false, erro: "migrations_pendentes" });
  } finally {
    await poolOwner.query("update schema_migrations set version = $1 where version = $2", [ULTIMA_MIGRATION, "00000000000000"]);
  }
});

test("GET /api/saude responde 503 banco_indisponivel quando o banco não responde", async () => {
  const fora = { connectionString: "postgres://app_system:x@127.0.0.1:1/cc_test" } as Hyperdrive;
  const r = await criarApp().request("/api/saude", {}, { ...TEST_ENV, DB_SYSTEM: fora }, ctxDeTeste);
  expect(r.status).toBe(503);
  expect(await r.json()).toEqual({ ok: false, erro: "banco_indisponivel" });
});

test("toda resposta de /api tem nosniff, inclusive 404", async () => {
  for (const caminho of ["/api/saude", "/api/nao-existe", "/api/eu"]) {
    const r = await criarApp().request(caminho, {}, TEST_ENV, ctxDeTeste);
    expect(r.headers.get("x-content-type-options"), caminho).toBe("nosniff");
  }
});
