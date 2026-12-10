// @vitest-environment jsdom
import { MAX_CORPO_EVENTOS_BYTES } from "@/regras/telemetria";
import { descarregar, descartarSessaoAnonima, emLotes, errosRegistrados, primeiraVezNaSessao, registrar, sessaoAnonimaId } from "./telemetria";

type Pedido = { rota: string; corpo: { sessaoAnonimaId?: string; eventos: { nome: string; origem: string; props: Record<string, unknown> }[] }; init: RequestInit };
let pedidos: Pedido[];
let resposta: () => Promise<Response>;

beforeEach(() => {
  descarregar(); // esvazia a fila de um teste anterior
  descartarSessaoAnonima();
  pedidos = [];
  resposta = async () => new Response(JSON.stringify({ aceitos: 1, descartados: 0 }), { status: 200 });
  globalThis.fetch = vi.fn(async (rota: string, init?: RequestInit) => {
    pedidos.push({ rota, corpo: JSON.parse(String(init?.body)), init: init! });
    return resposta();
  }) as unknown as typeof fetch;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("fila e lote", () => {
  it("com 20 eventos na fila envia na hora, num lote só", () => {
    for (let i = 0; i < 20; i++) registrar("assinatura_tela_aberta", {}, "c1");
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.corpo.eventos).toHaveLength(20);
  });

  it("emLotes corta em 20 eventos e em 8 KB de corpo", () => {
    const pequenos = Array.from({ length: 45 }, (_, i) => i);
    expect(emLotes(pequenos, (l) => JSON.stringify(l)).map((l) => l.length)).toEqual([20, 20, 5]);
    const grande = "x".repeat(3000); // 3 por lote passa de 8 KB
    const lotes = emLotes([grande, grande, grande, grande, grande], (l) => JSON.stringify({ eventos: l }));
    expect(lotes.map((l) => l.length)).toEqual([2, 2, 1]);
    for (const l of lotes) expect(new TextEncoder().encode(JSON.stringify({ eventos: l })).length).toBeLessThanOrEqual(MAX_CORPO_EVENTOS_BYTES);
  });

  it("espera alguns segundos antes de enviar o que tem, com keepalive", () => {
    vi.useFakeTimers();
    registrar("assinatura_tela_aberta", {}, "c1");
    expect(pedidos).toHaveLength(0);
    vi.advanceTimersByTime(5_000);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.init).toMatchObject({ method: "POST", keepalive: true, credentials: "same-origin" });
  });

  it("envia ao esconder a página", () => {
    registrar("assinatura_tela_aberta", {}, "c1");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    expect(pedidos).toHaveLength(1);
  });

  it("props fora do catálogo não saem do navegador", () => {
    // @ts-expect-error chave a mais (ex.: um e-mail) no evento
    registrar("venda_assinar_clicado", { plano: "simples", email: "a@x.com" });
    registrar("cadastro_erro_validacao", { campo: "valor_digitado" });
    descarregar();
    expect(pedidos).toHaveLength(0);
  });
});

describe("rota por tipo de usuário", () => {
  it("visitante: POST /api/eventos com o sessaoAnonimaId do sessionStorage", () => {
    registrar("venda_assinar_clicado", { plano: "simples" });
    descarregar();
    expect(pedidos[0]!.rota).toBe("/api/eventos");
    expect(pedidos[0]!.corpo).toEqual({ sessaoAnonimaId: sessionStorage.getItem("cc:sessao-anonima"), eventos: [{ nome: "venda_assinar_clicado", origem: "web", props: { plano: "simples" } }] });
    expect(pedidos[0]!.corpo.sessaoAnonimaId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("membro: POST /api/contas/:contaId/eventos, sem sessaoAnonimaId", () => {
    registrar("cancelar_dialogo_aberto", {}, "c1");
    registrar("venda_assinar_clicado", { plano: "simples" });
    descarregar();
    expect(pedidos.map((p) => p.rota).sort()).toEqual(["/api/contas/c1/eventos", "/api/eventos"]);
    expect(pedidos.find((p) => p.rota === "/api/contas/c1/eventos")!.corpo).toEqual({ eventos: [{ nome: "cancelar_dialogo_aberto", origem: "web", props: {} }] });
  });
});

describe("sessão anônima", () => {
  it("o id é o mesmo na aba até o cadastro e some depois", () => {
    const id = sessaoAnonimaId();
    expect(sessaoAnonimaId()).toBe(id);
    expect(sessionStorage.getItem("cc:sessao-anonima")).toBe(id);
    descartarSessaoAnonima();
    expect(sessionStorage.getItem("cc:sessao-anonima")).toBeNull();
    expect(sessaoAnonimaId()).not.toBe(id);
  });

  it("sem sessionStorage (aba privada) o id fica na memória", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    const id = sessaoAnonimaId();
    expect(sessaoAnonimaId()).toBe(id);
    expect(primeiraVezNaSessao("privada")).toBe(true);
    expect(primeiraVezNaSessao("privada")).toBe(false);
  });
});

describe("falha silenciosa", () => {
  it("409 sessao_ativa: o lote é descartado e não volta", async () => {
    resposta = async () => new Response(JSON.stringify({ erro: "sessao_ativa" }), { status: 409 });
    registrar("venda_assinar_clicado", { plano: "simples" });
    descarregar();
    await Promise.resolve();
    descarregar();
    vi.useFakeTimers();
    vi.advanceTimersByTime(60_000);
    expect(pedidos).toHaveLength(1);
  });

  it("erro de rede: não lança, não escreve no console e não tenta de novo", async () => {
    const erro = vi.spyOn(console, "error");
    const aviso = vi.spyOn(console, "warn");
    resposta = () => Promise.reject(new TypeError("Failed to fetch"));
    registrar("assinatura_tela_aberta", {}, "c1");
    expect(() => descarregar()).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    descarregar();
    expect(pedidos).toHaveLength(1);
    expect(erro).not.toHaveBeenCalled();
    expect(aviso).not.toHaveBeenCalled();
  });
});

describe("cadastro_erro_validacao (T-03)", () => {
  it("um evento por campo, só o nome, e devolve os erros como vieram", () => {
    const erros = { email: "E-mail inválido", documento: "CPF ou CNPJ inválido" };
    expect(errosRegistrados(erros)).toBe(erros);
    descarregar();
    expect(pedidos[0]!.corpo.eventos.map((e) => e.props)).toEqual([{ campo: "email" }, { campo: "documento" }]);
    expect(JSON.stringify(pedidos[0]!.corpo)).not.toContain("inválido");
  });
});
