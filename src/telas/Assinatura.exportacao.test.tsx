// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { unzipSync } from "fflate";
import { MemoryRouter, Outlet, Route, Routes } from "react-router";
import { SoGestor } from "@/componentes/PorPerfil";
import { chaves } from "@/consultas";
import { type Assinatura as DadosAssinatura, chaveAssinatura, type EscritorioConta } from "@/consultas-assinatura";
import { exportarDados, REVOGAR_EM_MS } from "@/lib/exportacao";
import { hojeBr } from "@/regras/datas";
import { Assinatura, CartaoDadosEscritorio } from "./Assinatura";

// Cartão "Dados do escritório" (H7, DESIGN_SPEC §5.7): o fetch da rota é falso e o download é capturado no clique.

const vazio = {
  geradoEm: "2026-12-10T12:00:00Z",
  escritorio: { nome: "Silva Correspondente", statusAssinatura: "suspensa", exclusaoEm: null },
  clientes: [],
  corretores: [],
  documentos: [],
  historico: [],
};

let resposta: () => Promise<Response>;
let baixados: { nome: string; blob: Blob }[];
let pedidos: { caminho: string; init?: RequestInit }[];
let q: QueryClient;
const json = (dados: unknown, status = 200) => async () => new Response(JSON.stringify(dados), { status });

beforeEach(() => {
  baixados = [];
  pedidos = [];
  resposta = json(vazio);
  globalThis.fetch = (async (caminho: string, init?: RequestInit) => {
    pedidos.push({ caminho, init });
    return caminho === "/api/contas/c1/exportacao" ? resposta() : new Response('{"erro":"nao_encontrado"}', { status: 404 });
  }) as typeof fetch;
  let blob: Blob;
  URL.createObjectURL = (b: Blob) => ((blob = b as Blob), "blob:zip");
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    baixados.push({ nome: this.download, blob });
  });
});
afterEach(() => vi.restoreAllMocks());

function montar() {
  q = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={q}>
      <CartaoDadosEscritorio contaId="c1" />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const botao = () => screen.getByRole("button", { name: /Exportar dados do escritório|Preparando os arquivos…/ }) as HTMLButtonElement;

test("sucesso: 'Preparando os arquivos…' com aria-busy, baixa o ZIP e avisa", async () => {
  let liberar!: () => void;
  resposta = () => new Promise((r) => (liberar = () => r(new Response(JSON.stringify(vazio)))));
  const u = montar();
  await u.click(botao());
  expect(botao().textContent).toBe("Preparando os arquivos…");
  expect(botao().getAttribute("aria-busy")).toBe("true");
  expect(botao().disabled).toBe(true);
  liberar();
  await screen.findByText("Dados baixados.");
  expect(botao().textContent).toBe("Exportar dados do escritório");
  expect(botao().disabled).toBe(false);
  expect(baixados.map((b) => b.nome)).toEqual([`dados-silva-correspondente-${hojeBr()}.zip`]);
});

test("escritório vazio: o ZIP tem os quatro CSV só com o cabeçalho", async () => {
  const u = montar();
  await u.click(botao());
  await screen.findByText("Dados baixados.");
  const zip = unzipSync(new Uint8Array(await baixados[0]!.blob.arrayBuffer()));
  expect(Object.keys(zip).sort()).toEqual(["clientes.csv", "corretores.csv", "documentos.csv", "historico.csv"]);
  for (const b of Object.values(zip)) {
    expect([...b.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM do UTF-8
    const csv = new TextDecoder("utf-8", { ignoreBOM: true }).decode(b);
    expect(csv.slice(1).split("\r\n")).toEqual([expect.stringContaining(";"), ""]);
  }
  expect(new TextDecoder().decode(zip["documentos.csv"]!)).toBe("ID do cliente;Cliente;Documento;Recebido em\r\n");
});

test("erro: avisa e deixa tentar de novo", async () => {
  resposta = json({ erro: "interno" }, 500);
  const u = montar();
  await u.click(botao());
  expect((await screen.findByRole("alert")).textContent).toBe("Não foi possível gerar os arquivos. Tente de novo.");
  expect(botao().disabled).toBe(false);
  expect(baixados).toHaveLength(0);
});

test("410 retencao_encerrada: avisa que os dados foram excluídos, sem tentar de novo", async () => {
  resposta = json({ erro: "retencao_encerrada", exclusaoEm: "2026-12-01" }, 410);
  const u = montar();
  await u.click(botao());
  await screen.findByText("O prazo para baixar os dados deste escritório terminou e eles já foram excluídos.");
  expect(screen.queryByText(/Tente de novo/)).toBeNull();
  expect(botao().disabled).toBe(true);
  expect(baixados).toHaveLength(0);
});

describe("privacidade: CPF, contatos e valores só passam pela memória da aba", () => {
  const CPF = "52998224725";
  const comCliente = {
    ...vazio,
    clientes: [
      {
        id: "11111111-1111-4111-8111-111111111111", corretorId: null, nome: "João da Ação", cpf: CPF, whatsapp: "11987654321",
        email: "joao@exemplo.com", modalidade: null, etapa: "cadastro", valorImovelCentavos: 35000000, valorFinanciadoCentavos: null,
        valorAvaliacaoCentavos: null, entradaCentavos: null, fgtsCentavos: null, subsidioCentavos: null, numeroContrato: null,
        dataAssinatura: null, proximaCobranca: null, intervaloCobranca: 3, qtdCobrancas: 0, ultimaCobranca: null, observacoes: null,
        finalizadoEm: null, pctContrato: null, pctProprio: null, remuneracaoRecebidaEm: null,
        criadoEm: "2026-12-01T13:00:00Z", atualizadoEm: "2026-12-01T13:00:00Z",
      },
    ],
  };
  const guardar = { caches: vi.fn(), indexedDB: vi.fn() };
  beforeEach(() => {
    resposta = json(comCliente);
    // o jsdom não tem Cache Storage nem IndexedDB: dublês que só registram se alguém tentar abrir
    Object.assign(globalThis, { caches: { open: guardar.caches, match: guardar.caches }, indexedDB: { open: guardar.indexedDB } });
    guardar.caches.mockClear();
    guardar.indexedDB.mockClear();
  });

  test.each([
    ["sucesso", 200, "Dados baixados."],
    ["erro", 500, "Não foi possível gerar os arquivos. Tente de novo."],
  ] as const)("%s: um só pedido, à rota e com no-store; nada em storage, cache ou telemetria", async (_, status, aviso) => {
    if (status !== 200) resposta = json({ erro: "interno" }, status);
    const gravar = vi.spyOn(Storage.prototype, "setItem");
    const u = montar();
    await u.click(botao());
    await screen.findByText(aviso);
    // nenhum POST /eventos: T-24 e T-25 são gravados pelo servidor, com as props do catálogo
    expect(pedidos.map((p) => [p.caminho, p.init?.method, p.init?.cache])).toEqual([["/api/contas/c1/exportacao", "GET", "no-store"]]);
    expect(gravar).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(guardar.caches).not.toHaveBeenCalled();
    expect(guardar.indexedDB).not.toHaveBeenCalled();
    expect("serviceWorker" in navigator).toBe(false);
    // o React Query não guarda a resposta: sem consulta, e a mutação termina sem dados
    expect(q.getQueryCache().getAll()).toHaveLength(0);
    expect(q.getMutationCache().getAll().map((m) => m.state.data)).toEqual([undefined]);
    expect(JSON.stringify(q.getMutationCache().getAll().map((m) => m.state))).not.toContain(CPF);
  });

  test("a URL do blob é revogada depois do download", async () => {
    const revogar = vi.fn();
    URL.revokeObjectURL = revogar;
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      await exportarDados("c1");
      expect(baixados).toHaveLength(1);
      expect(revogar).not.toHaveBeenCalled();
      vi.advanceTimersByTime(REVOGAR_EM_MS);
      expect(revogar).toHaveBeenCalledWith("blob:zip");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("só o gestor vê o cartão", () => {
  const assinatura: DadosAssinatura = {
    plano: "com_corretores",
    status: "suspensa",
    valorCentavos: 14900,
    documentoMascarado: "***.***.789-09",
    proximoVencimento: null,
    ultimaFatura: null,
    canceladaEm: null,
    acessoAte: null,
    primeiroPagamentoEm: "2026-11-05",
    podeDesistir: false,
    estorno: null,
  };
  const escritorio: EscritorioConta = { contaId: "c1", nomeEscritorio: "Silva", perfil: "gestor", plano: "com_corretores", statusAssinatura: "suspensa", ativa: false, ativaAte: null, faturaVencidaEm: "2026-11-05", acessoAte: null, cancelamentoAgendado: false, exclusaoEm: null };

  // a mesma proteção da rota real (`rotas.tsx`): `/e/:contaId/assinatura` dentro de <SoGestor>
  function tela(perfil: EscritorioConta["perfil"]) {
    const q = new QueryClient();
    q.setQueryData(chaveAssinatura("c1"), assinatura);
    q.setQueryData(chaves.eu, { usuario: { id: "u", nome: "Ana", email: "a@x.com" }, escritorios: [{ ...escritorio, perfil }], termosPendentes: false });
    render(
      <QueryClientProvider client={q}>
        <MemoryRouter initialEntries={["/e/c1/assinatura"]}>
          <Routes>
            <Route path="/e/:contaId" element={<Outlet context={{ ...escritorio, perfil }} />}>
              <Route index element={<p>Início do escritório</p>} />
              <Route path="assinatura" element={<SoGestor><Assinatura /></SoGestor>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  test("gestor, com a conta suspensa (modo leitura): cartão e botão ativos", () => {
    tela("gestor");
    expect(screen.getByRole("heading", { name: "Dados do escritório" })).toBeTruthy();
    expect(botao().disabled).toBe(false);
  });

  test.each(["funcionaria", "corretor"] as const)("%s não vê o cartão", (perfil) => {
    tela(perfil);
    expect(screen.getByText("Início do escritório")).toBeTruthy();
    expect(screen.queryByText("Dados do escritório")).toBeNull();
  });
});
