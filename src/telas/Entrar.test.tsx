// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { Entrar } from "./Entrar";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

function montar(eu: Response, busca = "?confirmado=1") {
  vi.stubGlobal("fetch", async () => eu);
  const consultas = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={consultas}>
      <MemoryRouter initialEntries={[`/entrar${busca}`]}>
        <Routes>
          <Route path="/entrar" element={<Entrar />} />
          <Route path="/" element={<p>app</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Entrar depois de confirmar o e-mail (D-46)", () => {
  it("com a sessão aberta na confirmação, segue para o app", async () => {
    montar(Response.json({ usuario: { id: "u1" }, escritorios: [] }));
    expect(await screen.findByText("app")).toBeTruthy();
    expect(localStorage.getItem("sessaoProvavel")).toBe("1");
  });

  it("sem sessão (confirmou em outro navegador), mostra o aviso e o formulário", async () => {
    montar(Response.json({ erro: "nao_autenticado" }, { status: 401 }));
    expect(await screen.findByText("E-mail confirmado. Agora é só entrar.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Entrar" })).toBeTruthy();
  });

  it("link vencido ou já usado (?error) não diz que confirmou", async () => {
    montar(Response.json({ usuario: { id: "u1" }, escritorios: [] }), "?confirmado=1&error=TOKEN_EXPIRED");
    expect(await screen.findByText(/venceu ou já foi usado/)).toBeTruthy();
    expect(screen.queryByText("E-mail confirmado. Agora é só entrar.")).toBeNull();
    expect(screen.queryByText("app")).toBeNull();
  });
});
