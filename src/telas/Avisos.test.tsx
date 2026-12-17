// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Outlet, Route, Routes } from "react-router";
import { chaves } from "@/consultas";
import type { EstadoPush } from "@/push";
import type { EscritorioResumo } from "@/tipos-api";
import { Avisos, TEXTO_ESTADO } from "./Avisos";

// Tela Avisos (DESIGN_SPEC §5.5): estados do push neste aparelho e o interruptor do e-mail diário.

let estado: EstadoPush = "desativado";
const ativarPush = vi.fn(async (): Promise<EstadoPush> => "ativado");
const desativarPush = vi.fn(async () => undefined);
vi.mock("@/push", () => ({
  estadoPush: async () => estado,
  ativarPush: () => ativarPush(),
  desativarPush: () => desativarPush(),
}));

type Chamada = { metodo: string; caminho: string; corpo: unknown };
let chamadas: Chamada[];
let lembreteEmail = true;
beforeEach(() => {
  chamadas = [];
  lembreteEmail = true;
  ativarPush.mockClear();
  globalThis.fetch = (async (caminho: string, init?: RequestInit) => {
    const metodo = init?.method ?? "GET";
    const corpo = init?.body ? JSON.parse(String(init.body)) : undefined;
    chamadas.push({ metodo, caminho, corpo });
    if (caminho === "/api/eu") return new Response(JSON.stringify(eu));
    if (caminho.endsWith("/preferencias")) {
      if (metodo === "PUT") lembreteEmail = (corpo as { lembreteEmail: boolean }).lembreteEmail;
      return new Response(JSON.stringify({ lembreteEmail }));
    }
    return new Response(JSON.stringify({ aceitos: 1, descartados: 0 }));
  }) as typeof fetch;
});

const eu = { usuario: { id: "u", nome: "Ana", email: "ana@exemplo.com" }, escritorios: [], termosPendentes: false };
const escritorio = { contaId: "c1", nomeEscritorio: "Silva", perfil: "gestor", plano: "com_corretores", statusAssinatura: "ativa", ativa: true } as EscritorioResumo;

function montar(e: EscritorioResumo = escritorio) {
  const q = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  q.setQueryData(chaves.eu, { ...eu, escritorios: [e] });
  render(
    <QueryClientProvider client={q}>
      <MemoryRouter initialEntries={["/e/c1/avisos"]}>
        <Routes>
          <Route path="/e/c1" element={<Outlet context={e} />}>
            <Route path="avisos" element={<Avisos />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

test("desativado: o navegador só pede permissão depois do clique em Ativar", async () => {
  estado = "desativado";
  const u = montar();
  expect(await screen.findByText(TEXTO_ESTADO.desativado)).toBeTruthy();
  expect(ativarPush).not.toHaveBeenCalled();
  await u.click(screen.getByRole("button", { name: "Ativar" }));
  expect(ativarPush).toHaveBeenCalledOnce();
  expect(await screen.findByText(TEXTO_ESTADO.ativado)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Desativar" })).toBeTruthy();
});

test("iPhone sem o app na tela de início e navegador sem suporte: só o texto, sem botão de ativar", async () => {
  estado = "iphone_sem_app";
  montar();
  expect(await screen.findByText(/Adicionar à Tela de Início/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Ativar" })).toBeNull();
});

test("e-mail diário: interruptor com o e-mail da pessoa; desligar pede confirmação e grava", async () => {
  estado = "ativado";
  const u = montar();
  const chave = await screen.findByRole("switch", { name: /E-mail diário para ana@exemplo.com/ });
  await screen.findByRole("switch", { checked: true });
  await u.click(chave);
  expect(screen.getByText("Sem o e-mail, só chega o aviso no celular (se estiver ativo).")).toBeTruthy();
  expect(chamadas.filter((c) => c.metodo === "PUT")).toHaveLength(0);
  await u.click(screen.getByRole("button", { name: "Desligar o e-mail" }));
  await screen.findByRole("switch", { checked: false });
  expect(chamadas.find((c) => c.metodo === "PUT")).toMatchObject({ caminho: "/api/contas/c1/preferencias", corpo: { lembreteEmail: false } });
});

test("conta em modo leitura: avisa que o lembrete fica parado", async () => {
  montar({ ...escritorio, statusAssinatura: "suspensa", ativa: false });
  expect(await screen.findByText(/o lembrete fica parado/)).toBeTruthy();
});

test("permissão negada: explica como liberar e oferece conferir de novo", async () => {
  estado = "negado";
  const u = montar();
  expect(await screen.findByText(/notificações estão bloqueadas/)).toBeTruthy();
  estado = "ativado";
  await u.click(screen.getByRole("button", { name: "Já liberei, conferir" }));
  expect(await screen.findByText(TEXTO_ESTADO.ativado)).toBeTruthy();
});

test("desativar com o servidor fora: o aparelho para de receber e a tela diz isso, sem falar em ativar", async () => {
  estado = "ativado";
  desativarPush.mockRejectedValueOnce(new Error("sem rede"));
  const u = montar();
  await u.click(await screen.findByRole("button", { name: "Desativar" }));
  expect(await screen.findByText(/Este aparelho já não recebe a notificação/)).toBeTruthy();
  expect(screen.getByText(TEXTO_ESTADO.desativado)).toBeTruthy();
  expect(screen.queryByText(/Não conseguimos ativar/)).toBeNull();
});
