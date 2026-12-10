import { type Cenario, como, criarCenario, linha, poolOwner, poolSystem } from "./ajudantes";

// M-8 (ARQUITETURA fase 4 §4): tabela do segundo fator só para o app_system; quem sai do admin perde o segundo fator.

let s: Cenario;
beforeEach(async () => {
  s = await criarCenario();
});

const comSegundoFator = async (usuario: string) => {
  await poolSystem.query(`insert into "twoFactor" (secret, "backupCodes", "userId") values ('cifrado', 'cifrados', $1)`, [usuario]);
  await poolSystem.query(`update "user" set "twoFactorEnabled" = true where id = $1`, [usuario]);
};

test("app_user não lê nem grava o segundo fator", async () => {
  await comSegundoFator(s.gA);
  for (const sql of [`select * from "twoFactor"`, `delete from "twoFactor"`, `insert into "twoFactor" (secret, "backupCodes", "userId") values ('a', 'b', '${s.gA}')`])
    await expect(como(s.gA, sql), sql).rejects.toThrow(/permission denied/);
});

test("tirar o adminSistema apaga o segundo fator; outras mudanças no usuário não", async () => {
  await poolOwner.query(`update "user" set "adminSistema" = true where id in ($1, $2)`, [s.gA, s.gB]);
  await comSegundoFator(s.gA);
  await comSegundoFator(s.gB);
  await poolSystem.query(`update "user" set name = 'Outro nome' where id = $1`, [s.gA]);
  expect((await poolSystem.query(`select 1 from "twoFactor" where "userId" = $1`, [s.gA])).rowCount).toBe(1);
  await poolOwner.query(`update "user" set "adminSistema" = false where id = $1`, [s.gA]);
  expect((await poolSystem.query(`select "userId" from "twoFactor"`)).rows).toEqual([{ userId: s.gB }]);
  expect(await linha(`select "twoFactorEnabled" as tf from "user" where id = $1`, [s.gA])).toEqual({ tf: false });
  expect(await linha(`select "twoFactorEnabled" as tf from "user" where id = $1`, [s.gB])).toEqual({ tf: true });
});
