import { readFileSync, readdirSync } from "node:fs";
import { comandosDestrutivos, MARCA, pendentes } from "./migrations-destrutivas";

const ler = (f: string) => readFileSync(`db/migrations/${f}`, "utf8");

test("acha o drop column do payload na parte up da fase_4", () => {
  expect(comandosDestrutivos(ler("20261209120000_fase_4.sql")).some((c) => c.includes("drop column payload"))).toBe(true);
});

test("migration que só acrescenta passa, mesmo com drop table no down e delete dentro de função", () => {
  expect(comandosDestrutivos(ler("20261210150000_alertas_sistema.sql"))).toEqual([]);
  expect(comandosDestrutivos(ler("20261210130000_segundo_fator.sql"))).toEqual([]);
});

test("toda migration do repo é lida sem erro", () => {
  for (const f of readdirSync("db/migrations")) expect(Array.isArray(comandosDestrutivos(ler(f)))).toBe(true);
});

test("pega os destrutivos, inclusive quebrados em linhas e sem COLUMN", () => {
  const casos = [
    "alter table a rename column x to y;",
    "truncate b;",
    "alter table c alter column d type text;",
    "alter table e drop f;",
    "drop\n  table g;",
    "drop materialized view h;",
    "delete from i;",
    "alter type j rename value 'k' to 'l';",
    "do $$ begin delete from clientes; end $$;", // bloco DO roda na migration
  ];
  for (const c of casos) expect(comandosDestrutivos(`-- migrate:up\n${c}\n-- migrate:down\n`), c).toHaveLength(1);
});

test("deixa passar o que não apaga dado", () => {
  const sql = [
    "-- migrate:up",
    "-- drop table e;",
    "drop policy p on f;",
    "drop function if exists g();",
    "drop trigger t on u;",
    "alter table v drop constraint w, drop default;",
    "create function x() returns void language plpgsql as $$ begin delete from y; drop table z; end $$;",
    "-- migrate:down",
    "drop table a;",
  ].join("\n");
  expect(comandosDestrutivos(sql)).toEqual([]);
  expect(comandosDestrutivos(`${MARCA}\n-- migrate:up\ntruncate b;\n`)).toEqual([]);
});

test("lê os pendentes do dbmate status e recusa saída estranha", () => {
  const status = "[X] 20261210150000_alertas_sistema.sql\n[ ] 20261216120000_nova.sql\n\nApplied: 1\nPending: 1\n";
  expect(pendentes(status)).toEqual(["20261216120000_nova.sql"]);
  expect(pendentes("Applied: 7\nPending: 0\n")).toEqual([]);
  expect(pendentes("Error: connection refused")).toBeNull();
  expect(pendentes("Applied: 1\nPending: 2\n")).toBeNull(); // formato mudou: não aprova em silêncio
});
