import { DOCUMENTOS } from "../../src/regras/catalogo";
import { type Exportacao, esquemaExportacao } from "../../src/regras/esquemas";
import { criarCenario, poolOwner } from "../db/ajudantes";
import { corretorLogado, escritorio } from "./cenario";

// H7 (ARQUITETURA fase 4 §11): GET /api/contas/:contaId/exportacao, só gestor, em qualquer status dentro da retenção.

beforeEach(async () => {
  await criarCenario();
});

type E = Awaited<ReturnType<typeof escritorio>>;
const exportar = (e: E, cookie = e.g, conta = e.conta) => e.req(`/api/contas/${conta}/exportacao`, { cookie });
const eventos = async (conta: string) =>
  (await poolOwner.query<{ nome: string; perfil: string; status_conta: string; props: object }>(
    `select nome, perfil, status_conta, props from eventos_produto where conta_id = $1 and nome like 'dados_escritorio%' order by id`,
    [conta],
  )).rows;
const auditorias = async (conta: string) =>
  (await poolOwner.query<{ usuario_id: string; entidade: string; entidade_id: string }>(
    `select usuario_id, entidade, entidade_id from auditoria where conta_id = $1 and acao = 'exportar'`,
    [conta],
  )).rows;

/** Escritório com um corretor, um cliente dele com remuneração, documento, histórico e um anexo; e um cliente na outra conta. */
async function comDados() {
  const e = await escritorio();
  const k = await corretorLogado(e, { conta: e.conta, gestora: e.g });
  const novo = async (body: object, conta = e.conta, cookie = e.g) =>
    (await e.json<{ id: string }>(e.req(`/api/contas/${conta}/clientes`, { body, cookie }))).id;
  const id = await novo({ nome: "Maria Souza", cpf: "529.982.247-25", corretorId: k.corretorId, valorImovelCentavos: 25000000 });
  await e.req(`/api/contas/${e.conta}/clientes/${id}/remuneracao`, { method: "PATCH", body: { pctProprio: 1.5 }, cookie: e.g });
  const [d1, d2] = DOCUMENTOS;
  await e.req(`/api/contas/${e.conta}/clientes/${id}/documentos/${d1!.codigo}`, { method: "PUT", body: { recebido: true }, cookie: e.g });
  // marcado e desmarcado: fica a linha com recebido_em nulo, que não é documento marcado
  await e.req(`/api/contas/${e.conta}/clientes/${id}/documentos/${d2!.codigo}`, { method: "PUT", body: { recebido: true }, cookie: e.g });
  await e.req(`/api/contas/${e.conta}/clientes/${id}/documentos/${d2!.codigo}`, { method: "PUT", body: { recebido: false }, cookie: e.g });
  await e.req(`/api/contas/${e.conta}/clientes/${id}/historico`, { body: { texto: "liga à tarde" }, cookie: e.g });
  await poolOwner.query(
    `insert into arquivos (conta_id, cliente_id, nome, caminho, tamanho, mime) values ($1, $2, 'rg-secreto.pdf', $3, 10, 'application/pdf')`,
    [e.conta, id, `${e.conta}/${id}/rg-secreto.pdf`],
  );
  await novo({ nome: "Cliente de Outra Conta" }, e.contaOutro, e.outro);
  return { e, k, id, doc: d1!.codigo };
}

test("gestor exporta a própria conta: formato do contrato, só esta conta, sem anexos; auditoria e T-24", async () => {
  const { e, k, id, doc } = await comDados();
  const r = await exportar(e);
  expect(r.status).toBe(200);
  expect(r.headers.get("cache-control")).toBe("no-store");
  const texto = await r.text();
  const x: Exportacao = esquemaExportacao.parse(JSON.parse(texto));
  expect(x.escritorio).toEqual({ nome: "Escritório Teste", statusAssinatura: "pendente", exclusaoEm: null });
  expect(x.clientes).toHaveLength(1);
  expect(x.clientes[0]).toMatchObject({ id, nome: "Maria Souza", cpf: "52998224725", corretorId: k.corretorId, valorImovelCentavos: 25000000, pctProprio: 1.5 });
  expect(x.corretores.map((c) => c.id)).toEqual([k.corretorId]);
  expect(x.documentos).toEqual([expect.objectContaining({ clienteId: id, tipo: doc })]);
  expect(x.historico.some((h) => h.clienteId === id && h.texto === "liga à tarde")).toBe(true);
  expect(texto).not.toContain("Cliente de Outra Conta");
  // anexos: nem a lista nem o caminho no Storage (o nome do arquivo só aparece no texto do histórico, como na ficha)
  expect(Object.keys(x)).toEqual(["geradoEm", "escritorio", "clientes", "corretores", "documentos", "historico"]);
  expect(texto).not.toContain(`${e.conta}/${id}/rg-secreto.pdf`);

  expect(await auditorias(e.conta)).toEqual([{ usuario_id: e.gId, entidade: "conta", entidade_id: e.conta }]);
  expect(await eventos(e.conta)).toEqual([{ nome: "dados_escritorio_exportados", perfil: "gestor", status_conta: "cortesia", props: {} }]);
});

test("escritório sem clientes: listas vazias", async () => {
  const e = await escritorio();
  const x = esquemaExportacao.parse(await e.json(exportar(e)));
  expect([x.clientes, x.corretores, x.documentos, x.historico]).toEqual([[], [], [], []]);
});

test("funcionária e corretor recebem 403; gestor de outra conta e sem sessão não veem nada", async () => {
  const { e } = await comDados();
  const k = await corretorLogado(e, { conta: e.conta, gestora: e.g, nome: "Bia" });
  expect(await (await exportar(e, e.f)).json()).toEqual({ erro: "sem_permissao" });
  const rc = await exportar(e, k.cookie);
  expect(rc.status).toBe(403);
  const ro = await exportar(e, e.outro);
  expect([ro.status, await ro.json()]).toEqual([404, { erro: "nao_encontrado" }]);
  expect((await exportar(e, "")).status).toBe(401);
  expect((await e.req("/api/contas/nao-e-uuid/exportacao", { cookie: e.g })).status).toBe(404);
  expect(await auditorias(e.conta)).toEqual([]);
  expect(await eventos(e.conta)).toEqual([]);
});

test("modo leitura: pendente, suspensa e cancelada dentro do prazo exportam; o status vai na T-24", async () => {
  const e = await escritorio();
  await poolOwner.query("update contas set ativa_ate = null where id = $1", [e.conta]); // pendente sem cortesia: não grava
  expect((await exportar(e)).status).toBe(200);

  await poolOwner.query("update contas set status_assinatura = 'suspensa', vencimento_em_aberto = hoje_br() - 10 where id = $1", [e.conta]);
  expect((await exportar(e)).status).toBe(200);

  // cancelada: exclusão em acesso_ate + 90; o 90º dia ainda exporta
  await poolOwner.query("update contas set status_assinatura = 'cancelada', acesso_ate = hoje_br() - 90 where id = $1", [e.conta]);
  const r = await exportar(e);
  expect(r.status).toBe(200);
  expect(esquemaExportacao.parse(await r.json()).escritorio.statusAssinatura).toBe("cancelada");
  expect((await eventos(e.conta)).map((x) => x.status_conta)).toEqual(["pendente", "suspensa", "cancelada"]);
  expect(await auditorias(e.conta)).toHaveLength(3);
});

test("cancelada depois do dia da exclusão: 410 retencao_encerrada, sem auditoria", async () => {
  const e = await escritorio();
  await poolOwner.query("update contas set status_assinatura = 'cancelada', acesso_ate = hoje_br() - 91 where id = $1", [e.conta]);
  const r = await exportar(e);
  const { rows } = await poolOwner.query<{ d: string }>("select (hoje_br() - 1)::text as d");
  expect([r.status, await r.json()]).toEqual([410, { erro: "retencao_encerrada", exclusaoEm: rows[0]!.d }]);
  expect(await auditorias(e.conta)).toEqual([]);
  expect(await eventos(e.conta)).toEqual([]);
});

test("falha na auditoria: 500 sem os dados e T-25 com a etapa", async () => {
  const e = await escritorio();
  // a auditoria passa a falhar só para esta conta
  await poolOwner.query(
    `create function falha_teste() returns trigger language plpgsql as $$ begin raise exception 'falha de teste'; end $$`,
  );
  await poolOwner.query(`create trigger falha_teste before insert on auditoria for each row when (new.acao = 'exportar') execute function falha_teste()`);
  try {
    const r = await exportar(e);
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ erro: "interno" });
    expect(await eventos(e.conta)).toEqual([{ nome: "dados_escritorio_erro", perfil: "gestor", status_conta: "cortesia", props: { etapa: "auditoria" } }]);
  } finally {
    await poolOwner.query("drop trigger falha_teste on auditoria; drop function falha_teste()");
  }
});
