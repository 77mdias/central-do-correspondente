import { registrarEvento } from "../../worker/telemetria";
import { type Cenario, criarCenario, poolApp, poolOwner, poolSystem } from "./ajudantes";

// M-9 (ARQUITETURA fase 4 §10, parecer do Guardião): eventos_produto só do app_system, sem dado pessoal.

let s: Cenario;
beforeEach(async () => {
  s = await criarCenario();
});

const eventos = async (conta: string) =>
  (await poolOwner.query<{ nome: string; perfil: string | null; status_conta: string | null }>(
    "select nome, perfil, status_conta from eventos_produto where conta_id = $1 order by id",
    [conta],
  )).rows;

test("app_user não lê nem grava eventos_produto (sem grant), mesmo sendo gestor da conta", async () => {
  for (const sql of ["select * from eventos_produto", "insert into eventos_produto (nome) values ('conta_dia_ativo')"]) {
    const c = await poolApp.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.usuario_id', $1, true)", [s.gA]);
      await expect(c.query(sql)).rejects.toMatchObject({ code: "42501" });
    } finally {
      await c.query("rollback");
      c.release();
    }
  }
});

test("app_system grava, lê e apaga; status_conta sai da linha da conta (cortesia = pendente com ativa_ate)", async () => {
  await registrarEvento(poolSystem, "conta_dia_ativo", s.contaA, {}, "gestor");
  await poolOwner.query("update contas set status_assinatura = 'pendente', ativa_ate = hoje_br() + 10 where id = $1", [s.contaB]);
  await registrarEvento(poolSystem, "conta_dia_ativo", s.contaB, {}, "funcionaria");
  expect(await eventos(s.contaA)).toEqual([{ nome: "conta_dia_ativo", perfil: "gestor", status_conta: "ativa" }]);
  expect(await eventos(s.contaB)).toEqual([{ nome: "conta_dia_ativo", perfil: "funcionaria", status_conta: "cortesia" }]);
  expect((await poolSystem.query("delete from eventos_produto where conta_id = $1", [s.contaA])).rowCount).toBe(1);
});

test("travas do banco: props só objeto até 1 KB, nome e perfil de lista", async () => {
  const ins = (nome: string, props: string, perfil: string | null = null) =>
    poolSystem.query("insert into eventos_produto (nome, perfil, props) values ($1, $2, $3::jsonb)", [nome, perfil, props]);
  await expect(ins("conta_dia_ativo", JSON.stringify({ x: "a".repeat(1100) }))).rejects.toMatchObject({ code: "23514" });
  await expect(ins("conta_dia_ativo", "[1]")).rejects.toMatchObject({ code: "23514" });
  await expect(ins("Nome Livre", "{}")).rejects.toMatchObject({ code: "23514" });
  await expect(ins("conta_dia_ativo", "{}", "dono")).rejects.toMatchObject({ code: "23514" });
});

test("falha da telemetria dentro de uma transação não derruba a ação (savepoint)", async () => {
  const c = await poolSystem.connect();
  try {
    await c.query("begin");
    await c.query(`insert into "rateLimit" (key, count, "lastRequest") values ('acao-principal', 1, 0)`);
    // conta inexistente: o insert falha (FK) e só ele é desfeito
    await registrarEvento(c, "conta_dia_ativo", "00000000-0000-4000-8000-000000000000", {});
    // props fora do catálogo: nem chega ao banco
    await registrarEvento(c, "asaas_erro", s.contaA, { operacao: "texto livre 123", codigo_http: 500 });
    await registrarEvento(c, "plano_trocado", s.contaA, { de: "simples", para: "com_corretores", acessos_desativados: 0 }, "gestor");
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
  expect((await poolOwner.query(`select count(*)::int as n from "rateLimit" where key = 'acao-principal'`)).rows[0].n).toBe(1);
  expect((await eventos(s.contaA)).map((e) => e.nome)).toEqual(["plano_trocado"]);
});

test("evento some se a ação desfizer (mesma transação)", async () => {
  const c = await poolSystem.connect();
  try {
    await c.query("begin");
    await registrarEvento(c, "conta_dia_ativo", s.contaA, {});
    await c.query("rollback");
  } finally {
    c.release();
  }
  expect(await eventos(s.contaA)).toEqual([]);
});

test("apagar a conta leva os eventos dela (on delete cascade)", async () => {
  const fk = await poolOwner.query<{ tipo: string }>(
    `select confdeltype as tipo from pg_constraint where conrelid = 'eventos_produto'::regclass and confrelid = 'contas'::regclass`,
  );
  expect(fk.rows).toEqual([{ tipo: "c" }]);
});
