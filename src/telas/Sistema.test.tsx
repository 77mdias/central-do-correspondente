// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { Casca } from "@/componentes/Casca";
import { chaves } from "@/consultas";
import { dataBr, hojeBr, somarDias } from "@/regras/datas";
import type { EscritorioResumo, Eu } from "@/tipos-api";
import { EscolherEscritorio } from "./EscolherEscritorio";
import { SegundoFator } from "./SegundoFator";
import { PainelSistema, SoAdmin } from "./Sistema";

// O jsdom não tem showModal/close do <dialog>: o mínimo fica aqui (como em Assinatura.dialogos.test.tsx).
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  if (!this.hasAttribute("open")) return;
  this.removeAttribute("open");
  this.dispatchEvent(new Event("close"));
};

const hoje = hojeBr();
const conta = (id: string, nome: string, status: string, criadaEm: string, extra: object = {}) => ({
  id,
  nomeEscritorio: nome,
  emailGestor: `${id.slice(0, 4)}@x.com`,
  documentoMascarado: "***.***.789-09",
  plano: "com_corretores",
  status,
  ativaAte: null,
  criadaEm,
  ...extra,
});
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const CONTAS = [
  conta(uuid(1), "Antiga Ativa", "ativa", "2026-10-01T12:00:00.000Z"),
  conta(uuid(2), "Nova Ativa", "ativa", "2026-12-01T12:00:00.000Z"),
  conta(uuid(3), "Aguarda", "pendente", "2026-12-02T12:00:00.000Z"),
  conta(uuid(4), "Suspensa Ltda", "suspensa", "2026-09-01T12:00:00.000Z"),
  conta(uuid(5), "Atrasada", "em_atraso", "2026-08-01T12:00:00.000Z"),
  conta(uuid(6), "Silva Correspondente", "pendente", "2026-11-01T12:00:00.000Z", { plano: "simples", ativaAte: somarDias(hoje, 20) }),
];
const CONTAGEM = { pendente: 2, ativa: 2, em_atraso: 1, suspensa: 1, cancelada: 0 };

let chamadas: { metodo: string; caminho: string; corpo: unknown }[];
let rotas: Record<string, () => Promise<Response>>;
const json = (dados: unknown, status = 200) => async () => new Response(JSON.stringify(dados), { status });
const lista = (contas = CONTAS, contagem = CONTAGEM) => json({ contas, contagem });

beforeEach(() => {
  chamadas = [];
  rotas = { "GET /api/sistema/contas": lista() };
  globalThis.fetch = (async (caminho: string, init?: RequestInit) => {
    const metodo = init?.method ?? "GET";
    chamadas.push({ metodo, caminho, corpo: init?.body ? JSON.parse(String(init.body)) : undefined });
    return (rotas[`${metodo} ${caminho}`] ?? rotas[`${metodo} ${caminho.split("?")[0]}`] ?? json({ erro: "nao_encontrado" }, 404))();
  }) as typeof fetch;
});

const euDe = (adminSistema: boolean, escritorios: EscritorioResumo[] = []): Eu => ({
  usuario: { id: "u", nome: "Jean", email: "j@x.com", adminSistema },
  escritorios,
  termosPendentes: false,
});
const escritorio: EscritorioResumo = { contaId: "c1", nomeEscritorio: "Meu", perfil: "gestor", plano: "com_corretores", statusAssinatura: "ativa", ativa: true, ativaAte: null, faturaVencidaEm: null, acessoAte: null, cancelamentoAgendado: false, exclusaoEm: null };

function montar(no: ReactNode, { eu = euDe(true) as Eu | null, em = "/sistema" } = {}) {
  const q = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  if (eu) q.setQueryData(chaves.eu, eu);
  else rotas["GET /api/eu"] = json({ erro: "nao_autenticado" }, 401);
  render(
    <QueryClientProvider client={q}>
      <MemoryRouter initialEntries={[em]}>
        <Routes>
          <Route path="/" element={<p>Página inicial</p>} />
          <Route path="/sistema" element={no} />
          <Route path="/sistema/segundo-fator" element={<p>Cadastro do segundo fator</p>} />
          <Route path="/e/:contaId/*" element={no} />
          <Route path="/escritorios" element={no} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const painel = <SoAdmin><PainelSistema /></SoAdmin>;
const tabela = async () => within(await screen.findByRole("table"));
const pedidosLista = () => chamadas.filter((c) => c.caminho.startsWith("/api/sistema/contas") && c.metodo === "GET").map((c) => c.caminho);

describe("acesso", () => {
  test("quem não é admin volta para / sem chamar a API do painel", async () => {
    montar(painel, { eu: euDe(false) });
    expect(await screen.findByText("Página inicial")).toBeTruthy();
    expect(pedidosLista()).toEqual([]);
  });

  test("sem sessão também volta para /, sem mandar para o login", async () => {
    montar(painel, { eu: null });
    expect(await screen.findByText("Página inicial")).toBeTruthy();
    expect(pedidosLista()).toEqual([]);
  });

  test("cadastro do segundo fator: quem não é admin volta para / sem ver a tela nem chamar o Better Auth", async () => {
    // a API deixa qualquer usuário ligar o segundo fator: a oferta do cadastro é só para administrador (rotas.tsx)
    montar(<SoAdmin><SegundoFator /></SoAdmin>, { eu: euDe(false, [escritorio]) });
    expect(await screen.findByText("Página inicial")).toBeTruthy();
    expect(screen.queryByLabelText("Confirme sua senha")).toBeNull();
    expect(chamadas.filter((c) => c.caminho.includes("/api/auth"))).toEqual([]);
  });

  test("link 'Painel do sistema' só para admin, no menu e na escolha de escritório", () => {
    montar(<Casca eu={euDe(true, [escritorio])} />, { em: "/e/c1" });
    expect(screen.getAllByRole("link", { name: "Painel do sistema" }).length).toBeGreaterThan(0);
    cleanup();
    montar(<Casca eu={euDe(false, [escritorio])} />, { em: "/e/c1" });
    expect(screen.queryByRole("link", { name: "Painel do sistema" })).toBeNull();
    expect(screen.queryByText(/segundo fator/i)).toBeNull();
    cleanup();
    montar(<EscolherEscritorio eu={euDe(true, [escritorio])} />, { em: "/escritorios" });
    expect(screen.getByRole("link", { name: "Painel do sistema" }).getAttribute("href")).toBe("/sistema");
    cleanup();
    montar(<EscolherEscritorio eu={euDe(false, [escritorio])} />, { em: "/escritorios" });
    expect(screen.queryByRole("link", { name: "Painel do sistema" })).toBeNull();
    expect(screen.queryByText(/segundo fator/i)).toBeNull();
  });
});

describe("lista", () => {
  test("ordem: em atraso, suspensa e aguardando primeiro; cortesia não pede atenção; depois as mais novas", async () => {
    montar(painel);
    const t = await tabela();
    const nomes = t.getAllByRole("rowheader").map((c) => c.textContent);
    expect(nomes).toEqual(["Atrasada", "Suspensa Ltda", "Aguarda", "Nova Ativa", "Silva Correspondente", "Antiga Ativa"]);
    expect(within(t.getByRole("row", { name: /Silva Correspondente/ })).getByText("Cortesia", { selector: "span" })).toBeTruthy();
  });

  test("CPF/CNPJ: mostra só o mascarado que a API manda, nada de cliente", async () => {
    montar(painel);
    const linha = within(await screen.findByRole("table")).getByRole("row", { name: /Nova Ativa/ });
    expect(within(linha).getByText("***.***.789-09")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11}/);
  });

  test("filtros: contagem da API, Todas soma, clique e setas trocam o status pedido", async () => {
    const u = montar(painel);
    await tabela();
    const abas = screen.getByRole("tablist", { name: "Filtrar por status" });
    expect(within(abas).getAllByRole("tab").map((a) => a.textContent)).toEqual([
      "Todas6", "Aguardando2", "Ativas2", "Em atraso1", "Suspensas1", "Canceladas0",
    ]);
    await u.click(within(abas).getByRole("tab", { name: /Suspensas/ }));
    expect(within(abas).getByRole("tab", { name: /Suspensas/ }).getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(pedidosLista()).toContain("/api/sistema/contas?status=suspensa"));
    await u.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(within(abas).getByRole("tab", { name: /Canceladas/ }));
    await waitFor(() => expect(pedidosLista()).toContain("/api/sistema/contas?status=cancelada"));
  });

  test("cortesia: botão à parte, com a contagem da API, combinado com a busca e o status", async () => {
    const silva = CONTAS.filter((c) => c.nomeEscritorio === "Silva Correspondente");
    rotas["GET /api/sistema/contas"] = json({ contas: CONTAS, contagem: CONTAGEM, contagemCortesia: 1 });
    rotas["GET /api/sistema/contas?busca=silva&cortesia=true"] = json({ contas: silva, contagem: CONTAGEM, contagemCortesia: 1 });
    rotas["GET /api/sistema/contas?busca=silva&status=pendente&cortesia=true"] = json({ contas: silva, contagem: CONTAGEM, contagemCortesia: 1 });
    const u = montar(painel);
    await tabela();
    const botao = screen.getByRole("button", { name: /^Cortesia/, pressed: false });
    expect(botao.textContent).toBe("Cortesia1");
    await u.click(botao);
    expect(botao.getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(pedidosLista()).toContain("/api/sistema/contas?cortesia=true"));
    await u.type(screen.getByLabelText("Buscar escritório"), "silva");
    await waitFor(() => expect(pedidosLista()).toContain("/api/sistema/contas?busca=silva&cortesia=true"));
    expect((await tabela()).getAllByRole("rowheader").map((c) => c.textContent)).toEqual(["Silva Correspondente"]);
    await u.click(screen.getByRole("tab", { name: /Aguardando/ }));
    await waitFor(() => expect(pedidosLista()).toContain("/api/sistema/contas?busca=silva&status=pendente&cortesia=true"));
    expect(botao.getAttribute("aria-pressed")).toBe("true");
  });

  test("cortesia sem contagemCortesia na resposta: o botão fica, sem número", async () => {
    montar(painel);
    await tabela();
    expect(screen.getByRole("button", { name: "Cortesia", pressed: false }).textContent).toBe("Cortesia");
  });

  test("vazio da cortesia: 'Ver todos' tira o filtro", async () => {
    rotas["GET /api/sistema/contas?cortesia=true"] = lista([]);
    const u = montar(painel);
    await tabela();
    await u.click(screen.getByRole("button", { name: "Cortesia", pressed: false }));
    expect(await screen.findByText("Nenhum escritório em cortesia.")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Ver todos" }));
    expect(screen.getByRole("button", { name: "Cortesia" }).getAttribute("aria-pressed")).toBe("false");
    expect(await screen.findByRole("table")).toBeTruthy();
  });

  test("vazio do filtro com 'Ver todos'", async () => {
    rotas["GET /api/sistema/contas?status=cancelada"] = lista([]);
    const u = montar(painel);
    await tabela();
    await u.click(screen.getByRole("tab", { name: /Canceladas/ }));
    expect(await screen.findByText("Nenhum escritório com este status.")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Ver todos" }));
    expect(screen.getByRole("tab", { name: /Todas/ }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByRole("table")).toBeTruthy();
  });

  test("busca por nome: vai para a API e mostra quando não acha", async () => {
    rotas["GET /api/sistema/contas?busca=silva"] = lista([]);
    const u = montar(painel);
    await tabela();
    await u.type(screen.getByLabelText("Buscar escritório"), "silva");
    expect(await screen.findByText('Nada encontrado para "silva".')).toBeTruthy();
  });

  test("vazio total", async () => {
    rotas["GET /api/sistema/contas"] = lista([], { pendente: 0, ativa: 0, em_atraso: 0, suspensa: 0, cancelada: 0 });
    montar(painel);
    expect(await screen.findByText("Nenhum escritório cadastrado ainda.")).toBeTruthy();
  });

  test("erro: ErroTela refaz a consulta", async () => {
    rotas["GET /api/sistema/contas"] = json({ erro: "interno" }, 500);
    const u = montar(painel);
    await screen.findByText("Não conseguimos carregar esta tela.");
    rotas["GET /api/sistema/contas"] = lista();
    await u.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("table")).toBeTruthy();
  });

  test("sem o segundo fator: só o aviso e o caminho para confirmar, sem busca nem filtros", async () => {
    rotas["GET /api/sistema/contas"] = json({ erro: "segundo_fator_pendente" }, 403);
    const u = montar(painel);
    expect(await screen.findByText("Confirme o segundo fator para abrir o painel.")).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByLabelText("Buscar escritório")).toBeNull();
    await u.click(screen.getByRole("link", { name: "Confirmar o segundo fator" }));
    expect(await screen.findByText("Cadastro do segundo fator")).toBeTruthy();
  });
});

describe("diálogo de cortesia", () => {
  const abrir = async (u: ReturnType<typeof userEvent.setup>, nome: string) => {
    await u.click((await tabela()).getByRole("button", { name: `Cortesia para ${nome}` }));
    return within(screen.getByRole("dialog"));
  };
  const patches = () => chamadas.filter((c) => c.metodo === "PATCH");

  test("salvar: plano e data a partir de amanhã vão no PATCH; sucesso fecha e avisa na lista", async () => {
    const id = uuid(2);
    rotas[`PATCH /api/sistema/contas/${id}`] = json({});
    const u = montar(painel);
    const d = await abrir(u, "Nova Ativa");
    expect(screen.getByRole("heading", { name: "Cortesia para Nova Ativa" })).toBeTruthy();
    expect((d.getByRole("radio", { name: "Com corretores" }) as HTMLInputElement).checked).toBe(true);
    const data = d.getByLabelText("Ativa até");
    expect(data.getAttribute("min")).toBe(somarDias(hoje, 1));
    expect(d.queryByRole("button", { name: "Encerrar cortesia hoje" })).toBeNull();
    const ate = somarDias(hoje, 90);
    fireEvent.change(data, { target: { value: ate } });
    await u.click(d.getByRole("radio", { name: "Simples" }));
    await u.click(d.getByRole("button", { name: "Salvar cortesia" }));
    expect(await screen.findByText(`Cortesia salva: Nova Ativa ativa até ${dataBr(ate)}.`)).toBeTruthy();
    expect(patches()).toEqual([{ metodo: "PATCH", caminho: `/api/sistema/contas/${id}`, corpo: { plano: "simples", ativaAte: ate } }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(pedidosLista().length).toBeGreaterThan(1); // a lista foi relida
  });

  test("data de hoje ou antes não sai do navegador", async () => {
    const u = montar(painel);
    const d = await abrir(u, "Nova Ativa");
    fireEvent.change(d.getByLabelText("Ativa até"), { target: { value: hoje } });
    await u.click(d.getByRole("button", { name: "Salvar cortesia" }));
    expect(d.getByText("Escolha uma data a partir de amanhã.")).toBeTruthy();
    expect(patches()).toEqual([]);
  });

  test("encerrar cortesia hoje: confirmação em linha e ativaAte null", async () => {
    const id = uuid(6);
    rotas[`PATCH /api/sistema/contas/${id}`] = json({});
    const u = montar(painel);
    const d = await abrir(u, "Silva Correspondente");
    expect((d.getByLabelText("Ativa até") as HTMLInputElement).value).toBe(somarDias(hoje, 20));
    await u.click(d.getByRole("button", { name: "Encerrar cortesia hoje" }));
    expect(d.getByText("Tem certeza? O escritório pode ficar em modo leitura.")).toBeTruthy();
    expect(patches()).toEqual([]);
    await u.click(d.getByRole("button", { name: "Encerrar cortesia" }));
    expect(await screen.findByText("Cortesia encerrada: Silva Correspondente.")).toBeTruthy();
    expect(patches().map((c) => c.corpo)).toEqual([{ ativaAte: null }]);
  });

  test("erro: a mensagem fica dentro do diálogo, que continua aberto", async () => {
    rotas[`PATCH /api/sistema/contas/${uuid(2)}`] = json({ erro: "interno" }, 500);
    const u = montar(painel);
    const d = await abrir(u, "Nova Ativa");
    fireEvent.change(d.getByLabelText("Ativa até"), { target: { value: somarDias(hoje, 10) } });
    await u.click(d.getByRole("button", { name: "Salvar cortesia" }));
    expect(await d.findByText("Não foi possível salvar. Nada mudou.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
