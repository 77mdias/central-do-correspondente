// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { Entrar } from "./Entrar";
import { QrCodigo, SegundoFator } from "./SegundoFator";
import { chaveDoUri } from "./segundo-fator";

// Fluxos do segundo fator (M-8) pelas rotas do plugin do Better Auth em /api/auth/two-factor/*.
// O cliente do Better Auth guarda o `fetch` ao ser criado (no import): o falso entra antes, por vi.hoisted.
const falso = vi.hoisted(() => {
  const f = { impl: fetch };
  globalThis.fetch = ((...a: Parameters<typeof fetch>) => f.impl(...a)) as typeof fetch;
  return f;
});
let chamadas: { caminho: string; corpo: unknown }[];
let rotas: Record<string, () => Promise<Response>>;
const json = (dados: unknown, status = 200) => async () =>
  new Response(JSON.stringify(dados), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  chamadas = [];
  rotas = {};
  falso.impl = (async (alvo: RequestInfo | URL, init?: RequestInit) => {
    const pedido = alvo instanceof Request ? alvo : new Request(new URL(String(alvo), "http://localhost"), init);
    const caminho = new URL(pedido.url).pathname;
    const texto = await pedido.text();
    chamadas.push({ caminho, corpo: texto ? JSON.parse(texto) : undefined });
    return (rotas[caminho] ?? json({ erro: "nao_encontrado" }, 404))();
  }) as typeof fetch;
});

function montar(no: ReactNode, em: string) {
  const q = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={q}>
      <MemoryRouter initialEntries={[em]}>
        <Routes>
          <Route path="/entrar" element={no} />
          <Route path="/sistema/segundo-fator" element={no} />
          <Route path="/sistema" element={<p>Painel aberto</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const corpos = (fim: string) => chamadas.filter((c) => c.caminho.endsWith(fim)).map((c) => c.corpo);
const CODIGO_ERRADO = json({ code: "INVALID_CODE", message: "Invalid code" }, 401);

describe("entrar com segundo fator", () => {
  async function ateOCodigo() {
    rotas["/api/auth/sign-in/email"] = json({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
    const u = montar(<Entrar />, "/entrar?volta=/sistema");
    await u.type(screen.getByLabelText("E-mail"), "admin@x.com");
    await u.type(screen.getByLabelText("Senha"), "segredo-123");
    await u.click(screen.getByRole("button", { name: "Entrar" }));
    await screen.findByLabelText("Código do aplicativo");
    return u;
  }

  test("código errado avisa e o certo entra e volta para onde ia", async () => {
    const u = await ateOCodigo();
    rotas["/api/auth/two-factor/verify-totp"] = CODIGO_ERRADO;
    await u.type(screen.getByLabelText("Código do aplicativo"), "111111");
    await u.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByText("Código incorreto. Confira e tente de novo.")).toBeTruthy();
    rotas["/api/auth/two-factor/verify-totp"] = json({ token: "t", user: {} });
    await u.clear(screen.getByLabelText("Código do aplicativo"));
    await u.type(screen.getByLabelText("Código do aplicativo"), "123 456");
    await u.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByText("Painel aberto")).toBeTruthy();
    expect(corpos("/verify-totp")).toEqual([{ code: "111111" }, { code: "123456" }]);
  });

  test("código de recuperação: errado avisa, o certo entra", async () => {
    const u = await ateOCodigo();
    await u.click(screen.getByRole("button", { name: "Usar um código de recuperação" }));
    rotas["/api/auth/two-factor/verify-backup-code"] = json({ code: "INVALID_BACKUP_CODE", message: "Invalid backup code" }, 401);
    await u.type(screen.getByLabelText("Código de recuperação"), "abcde-fghij");
    await u.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByText("Código incorreto. Confira e tente de novo.")).toBeTruthy();
    rotas["/api/auth/two-factor/verify-backup-code"] = json({ token: "t", user: {} });
    await u.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByText("Painel aberto")).toBeTruthy();
    expect(corpos("/verify-backup-code")).toEqual([{ code: "abcde-fghij" }, { code: "abcde-fghij" }]);
    expect(corpos("/verify-totp")).toEqual([]);
  });

  test("tempo do código acabou: volta para e-mail e senha", async () => {
    const u = await ateOCodigo();
    rotas["/api/auth/two-factor/verify-totp"] = json({ code: "INVALID_TWO_FACTOR_COOKIE", message: "Invalid two factor cookie" }, 401);
    await u.type(screen.getByLabelText("Código do aplicativo"), "123456");
    await u.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(await screen.findByText("O tempo para digitar o código acabou. Entre de novo com e-mail e senha.")).toBeTruthy();
    expect(screen.getByLabelText("Senha")).toBeTruthy();
  });
});

describe("cadastro do segundo fator", () => {
  const URI = "otpauth://totp/Central%20do%20Correspondente:admin%40x.com?secret=JBSWY3DPEHPK3PXPJBSW&issuer=Central%20do%20Correspondente";

  test("senha errada não avança", async () => {
    rotas["/api/auth/two-factor/enable"] = json({ code: "INVALID_PASSWORD", message: "Invalid password" }, 400);
    const u = montar(<SegundoFator />, "/sistema/segundo-fator");
    await u.type(screen.getByLabelText("Confirme sua senha"), "errada");
    await u.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByText("Senha incorreta.")).toBeTruthy();
    expect(screen.queryByLabelText("Código do aplicativo")).toBeNull();
  });

  test("senha → chave e códigos de recuperação → código errado avisa, o certo abre o painel", async () => {
    rotas["/api/auth/two-factor/enable"] = json({ totpURI: URI, backupCodes: ["aaaaa-11111", "bbbbb-22222"] });
    const u = montar(<SegundoFator />, "/sistema/segundo-fator");
    await u.type(screen.getByLabelText("Confirme sua senha"), "segredo-123");
    await u.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByText("JBSW Y3DP EHPK 3PXP JBSW")).toBeTruthy();
    expect(screen.getByRole("img", { name: "QR code para cadastrar no aplicativo autenticador" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Códigos de recuperação" }).textContent).toBe("aaaaa-11111bbbbb-22222");
    expect(screen.getByText(/Eles não aparecem de novo/)).toBeTruthy();
    expect(corpos("/enable")).toEqual([{ password: "segredo-123" }]);

    rotas["/api/auth/two-factor/verify-totp"] = CODIGO_ERRADO;
    await u.type(screen.getByLabelText("Código do aplicativo"), "000000");
    await u.click(screen.getByRole("button", { name: "Confirmar e abrir o painel" }));
    expect(await screen.findByText("Código incorreto. Confira e tente de novo.")).toBeTruthy();

    rotas["/api/auth/two-factor/verify-totp"] = json({ token: "t", user: {} });
    await u.clear(screen.getByLabelText("Código do aplicativo"));
    await u.type(screen.getByLabelText("Código do aplicativo"), "654321");
    await u.click(screen.getByRole("button", { name: "Confirmar e abrir o painel" }));
    expect(await screen.findByText("Painel aberto")).toBeTruthy();
  });
});

test("chaveDoUri separa a chave em grupos de 4", () => {
  expect(chaveDoUri("otpauth://totp/x?secret=ABCDEFGHIJ")).toBe("ABCD EFGH IJ");
});

test("QR do totpURI: SVG com rótulo, fundo branco e margem de 4 módulos sem módulo escuro", () => {
  render(<QrCodigo texto="otpauth://totp/Central:admin%40x.com?secret=JBSWY3DPEHPK3PXP&issuer=Central" />);
  const svg = screen.getByRole("img", { name: "QR code para cadastrar no aplicativo autenticador" });
  const [, , lado] = svg.getAttribute("viewBox")!.split(" ").map(Number);
  expect(lado).toBeGreaterThanOrEqual(21 + 8); // versão 1 + 4 de cada lado
  const [fundo, ...modulos] = Array.from(svg.querySelectorAll("rect"));
  expect(fundo!.getAttribute("fill")).toBe("#fff");
  expect(modulos.length).toBeGreaterThan(100);
  for (const m of modulos) {
    const [x, y] = [Number(m.getAttribute("x")), Number(m.getAttribute("y"))];
    expect(m.getAttribute("fill")).toBe("#000");
    expect(Math.min(x, y)).toBeGreaterThanOrEqual(4);
    expect(Math.max(x, y)).toBeLessThan(lado! - 4);
  }
});
