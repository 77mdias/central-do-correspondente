import { liberarConta } from "../../scripts/conta-liberar";
import { type Cenario, criarCenario, criarConta, criarMembro, criarUsuario, linha, poolOwner } from "./ajudantes";

let s: Cenario;
let admin: string;
beforeEach(async () => {
  s = await criarCenario();
  await poolOwner.query("update contas set status_assinatura = 'pendente'");
  admin = await criarUsuario("admin@sistema.com");
  await poolOwner.query(`update "user" set "adminSistema" = true where id = $1`, [admin]);
});

const ativa = async (conta: string) => (await linha<{ ok: boolean }>("select conta_ativa($1) as ok", [conta])).ok;

test("libera pelo e-mail do gestor, com auditoria em nome do administrador", async () => {
  expect(await ativa(s.contaB)).toBe(false);
  expect(await liberarConta(poolOwner, "GB@b.com", "2099-12-31", "admin@sistema.com")).toEqual({ ok: true, contaId: s.contaB });
  expect(await linha("select ativa_ate::text as d from contas where id = $1", [s.contaB])).toEqual({ d: "2099-12-31" });
  expect(await ativa(s.contaB)).toBe(true);
  expect(
    await linha("select usuario_id, acao::text, entidade, detalhe->'depois'->>'ativa_ate' as ate from auditoria where conta_id = $1 and entidade = 'cortesia'", [s.contaB]),
  ).toEqual({ usuario_id: admin, acao: "alterar", entidade: "cortesia", ate: "2099-12-31" });
  // T-14 (telemetria): cortesia definida, pelo administrador, sem dado pessoal
  expect(await linha("select perfil, props->>'acao' as acao, (props->>'dias')::int > 0 as dias from eventos_produto where conta_id = $1 and nome = 'cortesia_alterada'", [s.contaB]))
    .toEqual({ perfil: "admin_sistema", acao: "definida", dias: true });
});

test("e-mail gestor de duas contas não grava e lista", async () => {
  const outra = await criarConta("simples", "pendente");
  await criarMembro(outra, s.gB, "gestor");
  const r = await liberarConta(poolOwner, "gb@b.com", "2099-12-31", "admin@sistema.com");
  expect(r).toMatchObject({ ok: false, motivo: "ambigua" });
  expect(r.ok === false && r.motivo === "ambigua" && r.contas.map((c) => c.id).sort()).toEqual([s.contaB, outra].sort());
  expect(await linha("select count(*)::int as n from contas where ativa_ate is not null")).toEqual({ n: 0 });
});

test("libera pelo id", async () => {
  expect(await liberarConta(poolOwner, s.contaSimples, "2099-12-31", "admin@sistema.com")).toEqual({ ok: true, contaId: s.contaSimples });
});

test("quem não é gestor não é encontrado", async () => {
  expect(await liberarConta(poolOwner, "fa@a.com", "2099-12-31", "admin@sistema.com")).toEqual({ ok: false, motivo: "nao_encontrada" });
});

test("sem administrador não grava", async () => {
  expect(await liberarConta(poolOwner, s.contaB, "2099-12-31", "ga@a.com")).toEqual({ ok: false, motivo: "sem_admin" });
  expect(await linha("select ativa_ate from contas where id = $1", [s.contaB])).toEqual({ ativa_ate: null });
});

test("data inválida ou no passado é recusada", async () => {
  await expect(liberarConta(poolOwner, s.contaB, "31/12/2099", "admin@sistema.com")).rejects.toThrow(/AAAA-MM-DD/);
  await expect(liberarConta(poolOwner, s.contaB, "2020-01-01", "admin@sistema.com")).rejects.toThrow(/data_no_passado/);
});
