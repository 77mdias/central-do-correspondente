import { randomUUID } from "node:crypto";
import { poolApp, poolOwner, poolSystem } from "./ajudantes";

// Registro de acesso de 6 meses (Marco Civil, art. 15; Política de Privacidade v2 §6): só o app_system.

test("app_user não lê nem grava registros_acesso (sem grant)", async () => {
  for (const sql of ["select * from registros_acesso", `insert into registros_acesso (usuario_id, ip) values ('${randomUUID()}', '1.2.3.4')`]) {
    await expect(poolApp.query(sql)).rejects.toMatchObject({ code: "42501" });
  }
});

test("app_system grava, lê e apaga com filtro de data", async () => {
  const u = randomUUID();
  await poolSystem.query("insert into registros_acesso (usuario_id, ip) values ($1, '203.0.113.7')", [u]);
  expect((await poolSystem.query("select ip from registros_acesso where usuario_id = $1", [u])).rows).toEqual([{ ip: "203.0.113.7" }]);
  expect((await poolSystem.query("delete from registros_acesso where usuario_id = $1 and criado_em < now() + interval '1 day'", [u])).rowCount).toBe(1);
});

test("o registro fica mesmo depois de o usuário ser apagado (sem chave estrangeira)", async () => {
  const id = (await poolOwner.query<{ id: string }>(`insert into "user" (name, email, "emailVerified", "updatedAt") values ('X', $1, true, now()) returning id`, [`${randomUUID()}@x.com`])).rows[0]!.id;
  await poolSystem.query("insert into registros_acesso (usuario_id, ip) values ($1, null)", [id]);
  await poolOwner.query(`delete from "user" where id = $1`, [id]);
  expect((await poolOwner.query("select count(*)::int as n from registros_acesso where usuario_id = $1", [id])).rows).toEqual([{ n: 1 }]);
});

test("IP com mais de 64 caracteres é recusado", async () => {
  await expect(poolSystem.query("insert into registros_acesso (usuario_id, ip) values ($1, $2)", [randomUUID(), "x".repeat(65)])).rejects.toMatchObject({ code: "23514" });
});
