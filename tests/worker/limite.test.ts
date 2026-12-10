import { consumirLimite } from "../../worker/auth";
import { poolOwner, poolSystem } from "../db/ajudantes";
import { appDeTeste } from "./ajudantes";
import { Pool } from "pg";
import { TEST_ENV } from "../test-env";

// Achado D-2 do Guardião: duas requisições juntas no limite de tentativas davam duplicate key em rateLimit_key_key.

const pool = new Pool({ connectionString: TEST_ENV.DB_SYSTEM.connectionString, max: 10 });
afterAll(() => pool.end());

test("concorrência: 10 pedidos juntos na mesma chave, sem erro, e só `max` passam", async () => {
  const chave = `teste-${Math.random()}`;
  const r = await Promise.all(Array.from({ length: 10 }, () => consumirLimite(pool, chave, { window: 60, max: 3 })));
  expect(r.filter((x) => x.allowed)).toHaveLength(3);
  expect(r.find((x) => !x.allowed)!.retryAfter).toBeGreaterThan(0);
  expect((await poolSystem.query(`select count(*)::int as n from "rateLimit" where key = $1`, [chave])).rows[0].n).toBe(1);
});

test("fora da janela recomeça em 1", async () => {
  const chave = `teste-${Math.random()}`;
  for (let i = 0; i < 3; i++) await consumirLimite(pool, chave, { window: 60, max: 3 });
  expect((await consumirLimite(pool, chave, { window: 60, max: 3 })).allowed).toBe(false);
  await poolOwner.query(`update "rateLimit" set "lastRequest" = "lastRequest" - 61000 where key = $1`, [chave]);
  expect((await consumirLimite(pool, chave, { window: 60, max: 3 })).allowed).toBe(true);
});

test("/verify-email com duas requisições simultâneas: o Better Auth usa o upsert (uma linha, as duas contadas)", async () => {
  await poolOwner.query(`delete from "rateLimit" where key like '%verify-email%'`);
  const erros: unknown[] = [];
  const espiao = vi.spyOn(console, "error").mockImplementation((...a) => void erros.push(a));
  const { req } = appDeTeste();
  const r = await Promise.all([req("/api/auth/verify-email?token=invalido"), req("/api/auth/verify-email?token=invalido")]);
  espiao.mockRestore();
  for (const x of r) expect(x.status).toBeLessThan(500);
  expect(erros).toEqual([]);
  const l = await poolSystem.query(`select count(*)::int as n, sum(count)::int as s from "rateLimit" where key like '%verify-email%'`);
  expect(l.rows[0]).toEqual({ n: 1, s: 2 });
});
