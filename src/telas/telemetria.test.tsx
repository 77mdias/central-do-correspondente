// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { FaixaConta } from "@/componentes/FaixaConta";
import { chaves } from "@/consultas";
import { type Assinatura, chaveAssinatura, type EscritorioConta } from "@/consultas-assinatura";
import { descarregar, descartarSessaoAnonima } from "@/telemetria";
import { ConteudoAssinatura } from "./Assinatura";
import { CriarEscritorio } from "./CriarEscritorio";

// Um teste por evento disparado pelo navegador: o nome certo, na hora certa, para a rota certa e sem dado pessoal.
// Os eventos saem pelo módulo de verdade; o teste força o envio (`descarregar`) e lê o que chegou no fetch.

HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.removeAttribute("open");
};

const URL_FATURA = "https://www.asaas.com/i/abc";
const base: Assinatura = {
  plano: "com_corretores",
  status: "ativa",
  valorCentavos: 14900,
  documentoMascarado: "***.***.789-09",
  proximoVencimento: "2027-01-05",
  ultimaFatura: { vencimento: "2026-12-05", valorCentavos: 14900, status: "paga", url: URL_FATURA, forma: "cartao" },
  canceladaEm: null,
  acessoAte: null,
  primeiroPagamentoEm: "2026-12-05",
  podeDesistir: false,
  estorno: null,
};
const escritorio: EscritorioConta = { contaId: "c1", nomeEscritorio: "Silva", perfil: "gestor", plano: "com_corretores", statusAssinatura: "ativa", ativa: true, ativaAte: null, faturaVencidaEm: null, acessoAte: null, cancelamentoAgendado: false, exclusaoEm: null };
const pendente = { ...escritorio, statusAssinatura: "pendente", ativa: false } as const;

type Chamada = { metodo: string; caminho: string; corpo: Record<string, unknown> | undefined };
let chamadas: Chamada[];
let rotas: Record<string, () => Promise<Response>>;
const json = (dados: unknown, status = 200) => async () => new Response(JSON.stringify(dados), { status });

afterEach(() => vi.restoreAllMocks());

beforeEach(() => {
  descarregar();
  descartarSessaoAnonima();
  sessionStorage.clear();
  chamadas = [];
  rotas = {};
  globalThis.fetch = (async (caminho: string, init?: RequestInit) => {
    const metodo = init?.method ?? "GET";
    chamadas.push({ metodo, caminho, corpo: init?.body ? JSON.parse(String(init.body)) : undefined });
    return (rotas[`${metodo} ${caminho}`] ?? json({ aceitos: 1, descartados: 0 }))();
  }) as typeof fetch;
});

/** Força o envio e devolve os eventos que saíram, com a rota de cada um. */
function eventos() {
  descarregar();
  return chamadas
    .filter((c) => c.caminho.endsWith("/eventos"))
    .flatMap((c) => (c.corpo!.eventos as { nome: string; props: Record<string, unknown> }[]).map((e) => ({ rota: c.caminho, nome: e.nome, props: e.props })));
}
const nomes = () => eventos().map((e) => e.nome);

function montar(no: ReactNode, eu: unknown, a: Assinatura = base, caminho = "/") {
  const q = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  q.setQueryData(chaveAssinatura("c1"), a);
  q.setQueryData(chaves.eu, eu);
  render(
    <QueryClientProvider client={q}>
      <MemoryRouter initialEntries={[caminho]}>{no}</MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const euCom = (e: EscritorioConta) => ({ usuario: { id: "u", nome: "Ana", email: "a@x.com" }, escritorios: [e], termosPendentes: false });

describe("cadastro do visitante", () => {
  it("T-03: campo recusado vira cadastro_erro_validacao em /api/eventos, só com o nome do campo", async () => {
    const u = montar(<CriarEscritorio />, null, base, "/criar-escritorio?plano=simples");
    await u.type(screen.getByLabelText("E-mail"), "ana@exemplo.com");
    await u.click(screen.getByRole("button", { name: "Criar conta e continuar" }));
    const ev = eventos();
    expect(ev.every((e) => e.rota === "/api/eventos" && e.nome === "cadastro_erro_validacao")).toBe(true);
    expect(ev.map((e) => e.props.campo).sort()).toEqual(["aceitouTermos", "documento", "nome", "nomeEscritorio", "senha"]);
    expect(JSON.stringify(chamadas)).not.toContain("ana@exemplo.com");
  });

  it("o sessaoAnonimaId vai no cadastro, os eventos saem antes dele e o id some depois", async () => {
    rotas["POST /api/cadastro"] = json({ ok: true });
    const u = montar(<CriarEscritorio />, null, base, "/criar-escritorio?plano=simples");
    await u.click(screen.getByRole("button", { name: "Criar conta e continuar" })); // recusado: gera eventos na fila
    await u.type(screen.getByLabelText("Seu nome"), "Ana Lima");
    await u.type(screen.getByLabelText("E-mail"), "ana@exemplo.com");
    await u.type(screen.getByLabelText("Senha"), "senha-segura-1");
    await u.type(screen.getByLabelText("Nome do escritório"), "Lima Correspondente");
    await u.type(screen.getByLabelText("CPF ou CNPJ do titular"), "52998224725");
    await u.click(screen.getByRole("checkbox"));
    await u.click(screen.getByRole("button", { name: "Criar conta e continuar" }));
    await waitFor(() => expect(chamadas.some((c) => c.caminho === "/api/cadastro")).toBe(true));
    const ordem = chamadas.filter((c) => c.metodo === "POST").map((c) => c.caminho);
    expect(ordem).toEqual(["/api/eventos", "/api/cadastro"]);
    const id = chamadas[0]!.corpo!.sessaoAnonimaId;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(chamadas.find((c) => c.caminho === "/api/cadastro")!.corpo!.sessaoAnonimaId).toBe(id);
    await waitFor(() => expect(sessionStorage.getItem("cc:sessao-anonima")).toBeNull());
  });
});

describe("Assinatura do gestor", () => {
  it("T-10: abrir a tela grava assinatura_tela_aberta na rota da conta", () => {
    montar(<ConteudoAssinatura escritorio={escritorio} />, euCom(escritorio));
    expect(eventos()).toEqual([{ rota: "/api/contas/c1/eventos", nome: "assinatura_tela_aberta", props: {} }]);
  });

  it("T-04, T-05 e T-06: passo de pagamento, fatura aberta e 'Já paguei'", async () => {
    rotas["POST /api/contas/c1/assinatura/conferir"] = json({ status: "pendente" });
    const a = { ...base, status: "pendente", primeiroPagamentoEm: null, ultimaFatura: { ...base.ultimaFatura!, status: "em_aberto" } } satisfies Assinatura;
    const u = montar(<ConteudoAssinatura escritorio={pendente} />, euCom(pendente), a);
    expect(nomes().sort()).toEqual(["assinatura_tela_aberta", "pagamento_passo_exibido"]);
    chamadas = [];
    // D-44: o link só aparece depois do pedido, que leva a forma escolhida (Pix aqui) para a fatura do Asaas
    rotas["POST /api/contas/c1/assinatura"] = json({ faturaUrl: URL_FATURA });
    // a aba nova abre no próprio clique (sem isso o navegador bloqueia) e recebe a fatura quando o pedido volta
    const aba = { opener: window as unknown, closed: false, location: { href: "" }, close: vi.fn(), document: document.implementation.createHTMLDocument("") };
    const abrir = vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
    await u.click(screen.getByRole("radio", { name: /Pix/ }));
    await u.click(screen.getByRole("button", { name: /Pagar/ }));
    expect(abrir).toHaveBeenCalledWith("", "_blank");
    expect(chamadas.find((c) => c.caminho === "/api/contas/c1/assinatura")).toMatchObject({ metodo: "POST", corpo: { forma: "pix" } });
    await waitFor(() => expect(aba.location.href).toBe(URL_FATURA));
    expect(aba.opener).toBeNull();
    abrir.mockRestore();
    await u.click(screen.getByRole("button", { name: "Já paguei" }));
    await screen.findByText(/Ainda não recebemos a confirmação/);
    expect(eventos().filter((e) => e.nome !== "assinatura_tela_aberta")).toEqual([
      { rota: "/api/contas/c1/eventos", nome: "fatura_aberta", props: { motivo: "primeira" } },
      { rota: "/api/contas/c1/eventos", nome: "ja_paguei_clicado", props: { resultado: "pendente" } },
    ]);
  });

  it("T-05: com a aba bloqueada pelo navegador, fica o link Pagar e o clique nele grava fatura_aberta", async () => {
    const a = { ...base, status: "pendente", primeiroPagamentoEm: null, ultimaFatura: { ...base.ultimaFatura!, status: "em_aberto" } } satisfies Assinatura;
    const u = montar(<ConteudoAssinatura escritorio={pendente} />, euCom(pendente), a);
    rotas["POST /api/contas/c1/assinatura"] = json({ faturaUrl: URL_FATURA });
    const abrir = vi.spyOn(window, "open").mockReturnValue(null);
    await u.click(screen.getByRole("button", { name: /Pagar/ }));
    const link = await screen.findByRole("link", { name: /Pagar/ });
    abrir.mockRestore();
    expect(link.getAttribute("href")).toBe(URL_FATURA);
    eventos();
    chamadas = [];
    link.addEventListener("click", (e) => e.preventDefault()); // o jsdom não navega
    await u.click(link);
    expect(eventos()).toEqual([{ rota: "/api/contas/c1/eventos", nome: "fatura_aberta", props: { motivo: "primeira" } }]);
  });

  it("T-04: o plano vai no pagamento_passo_exibido", () => {
    montar(<ConteudoAssinatura escritorio={pendente} />, euCom(pendente), { ...base, status: "pendente", plano: "simples" });
    expect(eventos().find((e) => e.nome === "pagamento_passo_exibido")!.props).toEqual({ plano: "simples" });
  });

  it("T-05: em atraso, 'Pagar fatura' grava fatura_aberta com motivo atraso", async () => {
    const atraso = { ...escritorio, statusAssinatura: "em_atraso" } as const;
    const u = montar(<ConteudoAssinatura escritorio={atraso} />, euCom(atraso), { ...base, status: "em_atraso" });
    eventos();
    chamadas = [];
    const link = screen.getByRole("link", { name: /Pagar fatura/ });
    link.addEventListener("click", (e) => e.preventDefault());
    await u.click(link);
    expect(eventos()).toEqual([{ rota: "/api/contas/c1/eventos", nome: "fatura_aberta", props: { motivo: "atraso" } }]);
  });

  it("T-21: abrir o diálogo de cancelar grava cancelar_dialogo_aberto, e só ao abrir", async () => {
    const u = montar(<ConteudoAssinatura escritorio={escritorio} />, euCom(escritorio));
    eventos();
    chamadas = [];
    expect(nomes()).toEqual([]);
    await u.click(screen.getByRole("button", { name: "Cancelar assinatura" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(eventos()).toEqual([{ rota: "/api/contas/c1/eventos", nome: "cancelar_dialogo_aberto", props: {} }]);
  });
});

describe("faixa da conta", () => {
  it("T-11: faixa_conta_exibida com o nome da tela, uma vez por sessão e status", () => {
    const suspensa = { ...escritorio, statusAssinatura: "suspensa", ativa: false } as const;
    montar(<FaixaConta escritorio={suspensa} />, euCom(suspensa), base, "/e/c1/clientes");
    expect(eventos()).toEqual([{ rota: "/api/contas/c1/eventos", nome: "faixa_conta_exibida", props: { tela: "clientes" } }]);
    chamadas = [];
    montar(<FaixaConta escritorio={suspensa} />, euCom(suspensa), base, "/e/c1/cobrar");
    expect(eventos()).toEqual([]);
  });

  it("T-11: sem faixa (conta ativa) não grava nada", () => {
    montar(<FaixaConta escritorio={escritorio} />, euCom(escritorio), base, "/e/c1");
    expect(eventos()).toEqual([]);
  });
});
