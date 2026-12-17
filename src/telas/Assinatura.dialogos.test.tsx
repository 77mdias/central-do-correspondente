// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { RecusaModoLeitura } from "@/componentes/RecusaModoLeitura";
import { chaves } from "@/consultas";
import { type Assinatura, chaveAssinatura, type EscritorioConta } from "@/consultas-assinatura";
import { chavesEscritorio } from "@/consultas-escritorio";
import { ConteudoAssinatura } from "./Assinatura";
import { NovoCliente } from "./ficha/NovoCliente";

// Cliques e foco dos diálogos. O jsdom não tem showModal/close nem o Esc do <dialog>: o mínimo do navegador fica
// aqui (abrir, fechar e o evento `cancel` do Esc). Foco inicial e volta do foco são do nosso Dialogo.
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  if (!this.hasAttribute("open")) return;
  this.removeAttribute("open");
  this.dispatchEvent(new Event("close"));
};
document.addEventListener("keydown", (e) => {
  const d = document.querySelector<HTMLDialogElement>("dialog[open]");
  if (e.key === "Escape" && d && d.dispatchEvent(new Event("cancel", { cancelable: true }))) d.close();
});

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
const eu = { usuario: { id: "u", nome: "Ana", email: "a@x.com" }, escritorios: [escritorio], termosPendentes: false };

type Chamada = { metodo: string; caminho: string; corpo: unknown };
let chamadas: Chamada[];
let rotas: Record<string, () => Promise<Response>>;
const json = (dados: unknown, status = 200) => async () => new Response(JSON.stringify(dados), { status });

beforeEach(() => {
  chamadas = [];
  rotas = { "GET /api/contas/c1/assinatura": json(base), "GET /api/eu": json(eu) };
  globalThis.fetch = (async (caminho: string, init?: RequestInit) => {
    const metodo = init?.method ?? "GET";
    chamadas.push({ metodo, caminho, corpo: init?.body ? JSON.parse(String(init.body)) : undefined });
    return (rotas[`${metodo} ${caminho}`] ?? json({ erro: "nao_encontrado" }, 404))();
  }) as typeof fetch;
});

let q: QueryClient;
function montar(no: ReactNode, a: Assinatura = base) {
  q = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  q.setQueryData(chaveAssinatura("c1"), a);
  q.setQueryData(chaves.eu, eu);
  q.setQueryData(chaves.equipe("c1"), {
    membros: [
      { id: "g", nome: "Marina", email: "m@x.com", perfil: "gestor", status: "ativo" },
      { id: "f", nome: "Ana", email: "a@x.com", perfil: "funcionaria", status: "ativo" },
    ],
    convites: [],
  });
  q.setQueryData(chavesEscritorio.corretores("c1"), []);
  render(
    <QueryClientProvider client={q}>
      <MemoryRouter>{no}</MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const dialogo = () => screen.getByRole("dialog");
const posts = (fim: string) => chamadas.filter((c) => c.metodo === "POST" && c.caminho.endsWith(fim));

test("cancelar: foco em Manter, Esc fecha e o foco volta para quem abriu", async () => {
  const u = montar(<ConteudoAssinatura escritorio={escritorio} />);
  const abrir = screen.getByRole("button", { name: "Cancelar assinatura" });
  await u.click(abrir);
  expect(document.activeElement).toBe(within(dialogo()).getByRole("button", { name: "Manter assinatura" }));
  await u.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(abrir);
  expect(posts("/cancelar")).toHaveLength(0);
});

test("cancelar com motivo: só rádios, e o motivo escolhido vai no pedido", async () => {
  rotas["POST /api/contas/c1/assinatura/cancelar"] = json({ acessoAte: "2027-01-04" });
  const u = montar(<ConteudoAssinatura escritorio={escritorio} />);
  await u.click(screen.getByRole("button", { name: "Cancelar assinatura" }));
  const d = within(dialogo());
  expect(d.getAllByRole("radio")).toHaveLength(6);
  expect(d.queryByRole("textbox")).toBeNull();
  expect(d.getAllByRole("radio").filter((r) => (r as HTMLInputElement).checked)).toHaveLength(0);
  await u.click(d.getByRole("radio", { name: "Vou usar outro sistema" }));
  await u.click(d.getByRole("button", { name: "Cancelar assinatura" }));
  await screen.findByText("Assinatura cancelada. Você usa até 04/01/2027.");
  expect(posts("/cancelar").map((c) => c.corpo)).toEqual([{ motivo: "outro_sistema" }]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("cancelar sem motivo ou com 'Prefiro não dizer' vai sem o campo", async () => {
  rotas["POST /api/contas/c1/assinatura/cancelar"] = json({ acessoAte: "2027-01-04" });
  const u = montar(<ConteudoAssinatura escritorio={escritorio} />);
  await u.click(screen.getByRole("button", { name: "Cancelar assinatura" }));
  await u.click(within(dialogo()).getByRole("radio", { name: "Prefiro não dizer" }));
  await u.click(within(dialogo()).getByRole("button", { name: "Cancelar assinatura" }));
  await screen.findByText(/Assinatura cancelada/);
  expect(posts("/cancelar").map((c) => c.corpo)).toEqual([{}]);
});

test("enquanto envia, Esc não fecha o diálogo", async () => {
  rotas["POST /api/contas/c1/assinatura/cancelar"] = () => new Promise<Response>(() => {});
  const u = montar(<ConteudoAssinatura escritorio={escritorio} />);
  await u.click(screen.getByRole("button", { name: "Cancelar assinatura" }));
  await u.click(within(dialogo()).getByRole("button", { name: "Cancelar assinatura" }));
  await within(dialogo()).findByRole("button", { name: "Cancelando…" });
  await u.keyboard("{Escape}");
  expect(screen.getByRole("dialog")).toBeTruthy();
});

test("troca para o Simples: foco em Cancelar, lista quem perde o acesso e confirma", async () => {
  rotas["POST /api/contas/c1/assinatura/plano"] = json({ plano: "simples", desativados: 1 });
  const u = montar(<ConteudoAssinatura escritorio={escritorio} />);
  await u.click(screen.getByRole("button", { name: "Trocar para o Simples" }));
  const d = within(dialogo());
  expect(document.activeElement).toBe(d.getByRole("button", { name: "Cancelar" }));
  expect(d.getByText("Ana (funcionária)")).toBeTruthy();
  expect(d.queryByText(/Marina/)).toBeNull();
  await u.click(d.getByRole("button", { name: "Mudar e tirar os acessos" }));
  await screen.findByText("Plano alterado para o Simples.");
  expect(posts("/plano").map((c) => c.corpo)).toEqual([{ plano: "simples" }]);
});

test("troca de plano com erro: a mensagem fica dentro do diálogo, que continua aberto", async () => {
  rotas["POST /api/contas/c1/assinatura/plano"] = json({ erro: "interno" }, 500);
  const u = montar(<ConteudoAssinatura escritorio={escritorio} />, { ...base, plano: "simples", valorCentavos: 9900 });
  await u.click(screen.getByRole("button", { name: "Trocar para o Com corretores" }));
  await u.click(within(dialogo()).getByRole("button", { name: "Mudar plano" }));
  await within(dialogo()).findByText("Não foi possível trocar o plano. Nada mudou. Tente de novo.");
  expect(posts("/plano").map((c) => c.corpo)).toEqual([{ plano: "com_corretores" }]);
});

test("desistência: pelo cartão e pelo atalho do cancelar, com foco em Voltar", async () => {
  rotas["POST /api/contas/c1/assinatura/desistir"] = json({ estorno: { status: "em_processamento" } });
  const u = montar(<ConteudoAssinatura escritorio={escritorio} />, { ...base, podeDesistir: true });
  await u.click(screen.getByRole("button", { name: "Cancelar assinatura" }));
  await u.click(within(dialogo()).getByRole("button", { name: "Desistir com reembolso" }));
  expect(within(dialogo()).getByRole("heading", { name: "Desistir da assinatura?" })).toBeTruthy();
  expect(document.activeElement).toBe(within(dialogo()).getByRole("button", { name: "Voltar" }));
  await u.click(within(dialogo()).getByRole("button", { name: "Desistir e pedir o reembolso" }));
  await screen.findByText("Desistência registrada. O reembolso foi pedido ao Asaas.");
  expect(posts("/desistir")).toHaveLength(1);
  expect(posts("/cancelar")).toHaveLength(0);
});

test("recusa conta_somente_leitura: o diálogo abre e o formulário continua preenchido", async () => {
  rotas["POST /api/contas/c1/clientes"] = json({ erro: "conta_somente_leitura", status: "suspensa" }, 403);
  const u = montar(
    <>
      <NovoCliente escritorio={escritorio} corretorInicial={null} aoCriar={() => {}} />
      <RecusaModoLeitura escritorio={escritorio} />
    </>,
  );
  await u.type(screen.getByLabelText("Nome completo"), "Cliente Teste");
  await u.type(screen.getByLabelText("WhatsApp"), "18999998888");
  // o botão de enviar fica desabilitado enquanto envia, então aqui não há para onde devolver o foco
  await u.click(screen.getByRole("button", { name: "Cadastrar cliente" }));
  const d = within(await screen.findByRole("dialog"));
  expect(d.getByText("Não foi possível salvar porque a assinatura está vencida. O que você digitou não foi salvo.")).toBeTruthy();
  expect(d.getByRole("link", { name: "Pagar fatura" })).toBeTruthy();
  await waitFor(() => expect(q.getQueryState(chaves.eu)?.isInvalidated).toBe(true)); // a faixa relê o status
  await u.click(d.getByRole("button", { name: "Agora não" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("Nome completo")).toHaveProperty("value", "Cliente Teste");
  expect(screen.getByLabelText("WhatsApp")).toHaveProperty("value", "18999998888");
});

test("recusa para a funcionária: sem link da fatura, só 'Entendi'", async () => {
  rotas["POST /api/contas/c1/clientes"] = json({ erro: "conta_somente_leitura", status: "suspensa" }, 403);
  const funcionaria = { ...escritorio, perfil: "funcionaria" as const };
  const u = montar(
    <>
      <NovoCliente escritorio={funcionaria} corretorInicial={null} aoCriar={() => {}} />
      <RecusaModoLeitura escritorio={funcionaria} />
    </>,
  );
  await u.type(screen.getByLabelText("Nome completo"), "Cliente Teste");
  await u.click(screen.getByRole("button", { name: "Cadastrar cliente" }));
  const d = within(await screen.findByRole("dialog"));
  expect(d.getByText("A conta está em modo leitura. Fale com o gestor do escritório.")).toBeTruthy();
  expect(d.queryByRole("link")).toBeNull();
  expect(document.activeElement).toBe(d.getByRole("button", { name: "Entendi" }));
});
