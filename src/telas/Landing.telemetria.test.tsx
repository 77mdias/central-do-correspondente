// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { chaves } from "@/consultas";
import { descarregar } from "@/telemetria";

// O motor da página de venda lê matchMedia e IntersectionObserver ao ser importado: o mínimo do navegador vem antes.
vi.hoisted(() => {
  globalThis.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof matchMedia;
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
});
const { Landing } = await import("./Landing");

test("T-01: 'Assinar plano' na página de venda grava venda_assinar_clicado com o plano, em /api/eventos", async () => {
  const corpos: { caminho: string; corpo: { eventos: { nome: string; props: unknown }[] } }[] = [];
  globalThis.fetch = (async (caminho: string, init?: RequestInit) => {
    if (init?.body) corpos.push({ caminho, corpo: JSON.parse(String(init.body)) });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const q = new QueryClient();
  q.setQueryData(chaves.eu, null);
  render(
    <QueryClientProvider client={q}>
      <MemoryRouter initialEntries={["/landing?plano=simples"]}>
        <Landing />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await userEvent.setup().click(screen.getByRole("button", { name: "Assinar plano" }));
  descarregar();
  const pedido = corpos[0]!;
  expect(pedido.caminho).toBe("/api/eventos");
  expect(pedido.corpo.eventos[0]).toEqual({ nome: "venda_assinar_clicado", origem: "web", props: { plano: "simples" } });
  // o formulário vazio também foi recusado: o resto do lote é cadastro_erro_validacao, só com nomes de campo
  expect(pedido.corpo.eventos.slice(1).every((e) => e.nome === "cadastro_erro_validacao")).toBe(true);
});
