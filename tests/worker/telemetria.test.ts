import { criarCenario, poolOwner } from "../db/ajudantes";
import { appDeTeste, criarUsuarioVerificado, entrar, gestorComEscritorio } from "./ajudantes";

// Telemetria (ARQUITETURA fase 4 §10, parecer M-9): POST /api/eventos, POST /api/contas/:contaId/eventos e os
// eventos que nascem no Worker.

let t: ReturnType<typeof appDeTeste>;
beforeEach(async () => {
  await criarCenario();
  t = appDeTeste();
});

const SESSAO = "0b6b6f7e-8f0e-4c55-9a8e-6d1e2f3a4b5c";
const ev = (nome: string, props: Record<string, unknown> = {}) => ({ nome, origem: "web", props });
type Linha = { nome: string; conta_id: string | null; perfil: string | null; status_conta: string | null; origem: string | null; props: Record<string, unknown> };
const eventos = async (where = "true", params: unknown[] = []) =>
  (await poolOwner.query<Linha>(`select nome, conta_id, perfil, status_conta, origem, props from eventos_produto where ${where} order by id`, params)).rows;

describe("POST /api/eventos (visitante sem sessão)", () => {
  test("grava sem conta, como visitante, com o sessao_anonima_id nas props", async () => {
    const r = await t.req("/api/eventos", { body: { sessaoAnonimaId: SESSAO, eventos: [ev("venda_assinar_clicado", { plano: "simples" }), ev("cadastro_erro_validacao", { campo: "documento" })] } });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ aceitos: 2, descartados: 0 });
    expect(await eventos()).toEqual([
      { nome: "venda_assinar_clicado", conta_id: null, perfil: "visitante", status_conta: null, origem: "web", props: { plano: "simples", sessao_anonima_id: SESSAO } },
      { nome: "cadastro_erro_validacao", conta_id: null, perfil: "visitante", status_conta: null, origem: "web", props: { campo: "documento", sessao_anonima_id: SESSAO } },
    ]);
  });

  test("lote misto: descarta só os eventos inválidos e grava os outros", async () => {
    const r = await t.req("/api/eventos", {
      body: {
        sessaoAnonimaId: SESSAO,
        eventos: [
          ev("assinatura_tela_aberta"), // fora da rota anônima
          ev("assinatura_ativada", { plano: "simples" }), // de servidor
          ev("nome_inventado"),
          ev("venda_assinar_clicado", { plano: "simples", email: "a@b.com" }), // chave a mais nas props
          ev("venda_assinar_clicado", { plano: "com_corretores" }),
        ],
      },
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ aceitos: 1, descartados: 4 });
    expect((await eventos()).map((e) => [e.nome, e.props.plano])).toEqual([["venda_assinar_clicado", "com_corretores"]]);
    // todos inválidos: 200 sem gravar nada
    const nenhum = await t.req("/api/eventos", { body: { sessaoAnonimaId: SESSAO, eventos: [ev("nome_inventado")] } });
    expect(await nenhum.json()).toEqual({ aceitos: 0, descartados: 1 });
    expect(await eventos()).toHaveLength(1);
  });

  test("envelope inválido recusa o lote inteiro: 400 com o caminho, nada gravado", async () => {
    const vinte = Array.from({ length: 21 }, () => ev("venda_assinar_clicado", { plano: "simples" }));
    const casos: [unknown, string[]][] = [
      [{ sessaoAnonimaId: SESSAO, contaId: SESSAO, eventos: [ev("venda_assinar_clicado", { plano: "simples" })] }, ["contaId"]],
      [{ eventos: [ev("venda_assinar_clicado", { plano: "simples" })] }, ["sessaoAnonimaId"]],
      [{ sessaoAnonimaId: SESSAO, eventos: vinte }, ["eventos"]], // acima de 20
      [{ sessaoAnonimaId: SESSAO, eventos: [] }, ["eventos"]],
    ];
    for (const [body, campos] of casos) {
      const r = await t.req("/api/eventos", { body });
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ erro: "validacao", campos });
    }
    const quebrado = await t.bruto("/api/eventos", { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    expect(quebrado.status).toBe(400);
    expect(await eventos()).toEqual([]);
  });

  test("corpo acima de 8 KB: 413", async () => {
    const r = await t.req("/api/eventos", { body: { sessaoAnonimaId: SESSAO, eventos: [ev("venda_assinar_clicado", { plano: "simples" })], x: "a".repeat(9000) } });
    expect(r.status).toBe(413);
    expect(await r.json()).toEqual({ erro: "corpo_grande" });
    expect(await eventos()).toEqual([]); // o lote inteiro, inclusive o evento válido
  });

  test("com sessão: 409 sessao_ativa (depois do cadastro, só pela rota da conta)", async () => {
    const { cookie } = await gestorComEscritorio(t.req);
    const r = await t.req("/api/eventos", { body: { sessaoAnonimaId: SESSAO, eventos: [ev("venda_assinar_clicado", { plano: "simples" })] }, cookie });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ erro: "sessao_ativa" });
  });

  test("limite por IP: 30 pedidos por minuto, depois 429 com Retry-After", async () => {
    const body = { sessaoAnonimaId: SESSAO, eventos: [ev("venda_assinar_clicado", { plano: "simples" })] };
    for (let i = 0; i < 30; i++) expect((await t.req("/api/eventos", { body })).status).toBe(200);
    const r = await t.req("/api/eventos", { body });
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await appDeTeste().req("/api/eventos", { body })).status).toBe(200); // outro IP segue livre
  });
});

describe("POST /api/contas/:contaId/eventos (membro)", () => {
  test("conta e perfil da URL e da sessão; status da conta do banco; vale em modo leitura", async () => {
    const g = await gestorComEscritorio(t.req);
    await poolOwner.query("update contas set status_assinatura = 'suspensa', ativa_ate = null where id = $1", [g.contaId]);
    const eventosLote = [ev("faixa_conta_exibida", { tela: "inicio" }), { ...ev("cancelar_dialogo_aberto"), origem: "pwa" }, ev("faixa_conta_exibida", { tela: "123" })];
    const r = await t.req(`/api/contas/${g.contaId}/eventos`, { body: { eventos: eventosLote }, cookie: g.cookie });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ aceitos: 2, descartados: 1 });
    expect(await eventos("nome <> 'cadastro_concluido'")).toEqual([
      { nome: "faixa_conta_exibida", conta_id: g.contaId, perfil: "gestor", status_conta: "suspensa", origem: "web", props: { tela: "inicio" } },
      { nome: "cancelar_dialogo_aberto", conta_id: g.contaId, perfil: "gestor", status_conta: "suspensa", origem: "pwa", props: {} },
    ]);
  });

  test("sem sessão 401; outra conta 404; sessaoAnonimaId ou perfil no corpo 400", async () => {
    const g = await gestorComEscritorio(t.req);
    const outra = await gestorComEscritorio(t.req);
    const url = `/api/contas/${g.contaId}/eventos`;
    const body = { eventos: [ev("assinatura_tela_aberta")] };
    expect((await t.req(url, { body })).status).toBe(401);
    const r = await t.req(url, { body, cookie: outra.cookie });
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ erro: "nao_encontrado" });
    expect((await t.req("/api/contas/nao-e-uuid/eventos", { body, cookie: g.cookie })).status).toBe(404);
    for (const extra of [{ sessaoAnonimaId: SESSAO }, { perfil: "gestor" }, { contaId: outra.contaId }]) {
      expect((await t.req(url, { body: { ...body, ...extra }, cookie: g.cookie })).status).toBe(400);
    }
    expect(await eventos("nome <> 'cadastro_concluido'")).toEqual([]);
  });
});

describe("eventos que nascem no Worker", () => {
  test("cadastro_concluido com o plano e o sessaoAnonimaId; valor inválido é ignorado e não recusa o cadastro", async () => {
    const email = "nova@x.com";
    await criarUsuarioVerificado(email, "senha-forte-1", "Nova");
    const cookie = await entrar(t.req, email, "senha-forte-1");
    const corpo = { nomeEscritorio: "Escritório Novo", documento: "123.456.789-09", plano: "simples", aceitouTermos: true };
    const a = await t.req("/api/cadastro", { body: { ...corpo, sessaoAnonimaId: SESSAO }, cookie });
    const b = await t.req("/api/cadastro", { body: { ...corpo, sessaoAnonimaId: "nao-e-uuid" }, cookie });
    expect([a.status, b.status]).toEqual([201, 201]);
    const contas = [((await a.json()) as { contaId: string }).contaId, ((await b.json()) as { contaId: string }).contaId];
    expect(await eventos("nome = 'cadastro_concluido'")).toEqual([
      { nome: "cadastro_concluido", conta_id: contas[0], perfil: "gestor", status_conta: "pendente", origem: null, props: { plano: "simples", sessao_anonima_id: SESSAO } },
      { nome: "cadastro_concluido", conta_id: contas[1], perfil: "gestor", status_conta: "pendente", origem: null, props: { plano: "simples" } },
    ]);
  });

  test("conta_dia_ativo uma vez por dia e primeiro_cliente_criado só no 1º cliente", async () => {
    const g = await gestorComEscritorio(t.req);
    for (const nome of ["Maria Souza", "João Lima"]) {
      expect((await t.req(`/api/contas/${g.contaId}/clientes`, { body: { nome }, cookie: g.cookie })).status).toBe(201);
    }
    const r = await eventos("conta_id = $1 and nome in ('conta_dia_ativo', 'primeiro_cliente_criado')", [g.contaId]);
    expect(r).toEqual([
      { nome: "conta_dia_ativo", conta_id: g.contaId, perfil: "gestor", status_conta: "cortesia", origem: null, props: {} },
      // sem assinatura nem cortesia registrada como evento: tempo desde a ativação desconhecido
      { nome: "primeiro_cliente_criado", conta_id: g.contaId, perfil: "gestor", status_conta: "cortesia", origem: null, props: { segundos_desde_ativacao: null } },
    ]);
  });

  test("gravacao_recusada_leitura com a rota, sem ids", async () => {
    const g = await gestorComEscritorio(t.req);
    await poolOwner.query("update contas set status_assinatura = 'suspensa', ativa_ate = null where id = $1", [g.contaId]);
    expect((await t.req(`/api/contas/${g.contaId}/clientes`, { body: { nome: "Maria Souza" }, cookie: g.cookie })).status).toBe(403);
    expect(await eventos("nome = 'gravacao_recusada_leitura'")).toEqual([
      { nome: "gravacao_recusada_leitura", conta_id: g.contaId, perfil: "gestor", status_conta: "suspensa", origem: null, props: { rota: "POST /api/contas/:id/clientes" } },
    ]);
  });

  test("falha ao gravar a telemetria não derruba a operação", async () => {
    const g = await gestorComEscritorio(t.req);
    const erros: unknown[] = [];
    const original = console.error;
    console.error = (x: unknown) => void erros.push(x);
    try {
      await poolOwner.query("revoke insert on eventos_produto from app_system");
      expect((await t.req(`/api/contas/${g.contaId}/clientes`, { body: { nome: "Maria Souza" }, cookie: g.cookie })).status).toBe(201);
    } finally {
      await poolOwner.query("grant insert on eventos_produto to app_system");
      console.error = original;
    }
    expect(erros).toContainEqual(expect.objectContaining({ onde: "telemetria: evento não gravado (conta_dia_ativo)", codigo: "42501" }));
  });
});
