import { type Cenario, criarCenario, poolOwner, poolSystem } from "./ajudantes";

// D-45 (condição do Guardião): desativar o membro apaga as inscrições de push dele, salvo outra participação ativa.

let s: Cenario;
beforeEach(async () => {
  s = await criarCenario();
});

const inscrever = (u: string) =>
  poolSystem.query("insert into push_inscricoes (usuario_id, endpoint, chaves) values ($1, $2, '{}')", [u, `https://fcm.googleapis.com/fcm/send/${u}`]);
const quantas = async (u: string) => (await poolOwner.query<{ n: number }>("select count(*)::int as n from push_inscricoes where usuario_id = $1", [u])).rows[0]!.n;

test("funcionária desativada perde as inscrições de push", async () => {
  await inscrever(s.fA);
  await poolOwner.query("update membros set status = 'desativado' where conta_id = $1 and usuario_id = $2", [s.contaA, s.fA]);
  expect(await quantas(s.fA)).toBe(0);
});

test("quem continua gestor ou funcionária em outro escritório mantém as inscrições", async () => {
  await poolOwner.query("insert into membros (conta_id, usuario_id, perfil, status) values ($1, $2, 'funcionaria', 'ativo')", [s.contaB, s.fA]);
  await inscrever(s.fA);
  await poolOwner.query("update membros set status = 'desativado' where conta_id = $1 and usuario_id = $2", [s.contaA, s.fA]);
  expect(await quantas(s.fA)).toBe(1);
});

test("mudar outra coisa no membro não apaga nada", async () => {
  await inscrever(s.gA);
  await poolOwner.query("update membros set lembrete_email = false where conta_id = $1 and usuario_id = $2", [s.contaA, s.gA]);
  expect(await quantas(s.gA)).toBe(1);
});
