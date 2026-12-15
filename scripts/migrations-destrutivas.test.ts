import { readFileSync } from "node:fs";
import { comandosDestrutivos, MARCA, pendentes } from "./migrations-destrutivas";

test("acha drop column na parte up da fase_4 (o caso do payload)", () => {
  const achados = comandosDestrutivos(readFileSync("db/migrations/20261209120000_fase_4.sql", "utf8"));
  expect(achados).toContain("drop column payload,");
  expect(achados).not.toContain("alter table membros drop column lembrete_email;"); // é do migrate:down
});

test("migration que só acrescenta passa, mesmo com drop table no down", () => {
  expect(comandosDestrutivos(readFileSync("db/migrations/20261210150000_alertas_sistema.sql", "utf8"))).toEqual([]);
});

test("pega rename, truncate e troca de tipo; ignora comentário e drop de política", () => {
  const sql = [
    "-- migrate:up",
    "alter table a rename column x to y;",
    "truncate b;",
    "alter table c alter column d type text;",
    "-- drop table e;",
    "drop policy p on f;",
    "drop function if exists g();",
    "-- migrate:down",
  ].join("\n");
  expect(comandosDestrutivos(sql)).toEqual(["alter table a rename column x to y;", "truncate b;", "alter table c alter column d type text;"]);
  expect(comandosDestrutivos(`${MARCA}\n${sql}`)).toEqual([]);
});

test("lê os pendentes do dbmate status e recusa saída estranha", () => {
  const status = "[X] 20261210150000_alertas_sistema.sql\n[ ] 20261216120000_nova.sql\n\nApplied: 1\nPending: 1\n";
  expect(pendentes(status)).toEqual(["20261216120000_nova.sql"]);
  expect(pendentes("Applied: 7\nPending: 0\n")).toEqual([]);
  expect(pendentes("Error: connection refused")).toBeNull();
});
