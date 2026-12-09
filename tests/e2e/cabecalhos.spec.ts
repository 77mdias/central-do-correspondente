import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

// Cabeçalhos de segurança do HTML (public/_headers) na raiz e numa rota profunda da SPA, e nenhuma violação de CSP
// no console. As respostas de /api/* vêm do Worker, com o próprio nosniff.

/** Cabeçalhos do bloco `/*` do public/_headers. */
const esperados = Object.fromEntries(
  readFileSync("public/_headers", "utf8")
    .split("\n")
    .filter((l) => /^\s+\S+:/.test(l))
    .map((l) => {
      const i = l.indexOf(":");
      return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()];
    }),
);

test("o public/_headers tem a CSP sem inline e os outros cabeçalhos", () => {
  expect(Object.keys(esperados).sort()).toEqual(["content-security-policy", "referrer-policy", "strict-transport-security", "x-content-type-options"]);
  expect(esperados["content-security-policy"]).not.toContain("unsafe-inline");
  expect(esperados["content-security-policy"]).toContain("object-src 'none'");
  expect(esperados["content-security-policy"]).toContain("frame-ancestors 'none'");
});

for (const caminho of ["/", "/e/00000000-0000-4000-8000-000000000000/assinatura"]) {
  test(`cabeçalhos e nenhuma violação de CSP em ${caminho}`, async ({ page }) => {
    const violacoes: string[] = [];
    page.on("console", (m) => {
      if (/content.security.policy|^CSP:/i.test(m.text())) violacoes.push(m.text());
    });
    // o script de teste roda fora da CSP da página e avisa cada bloqueio
    await page.addInitScript(() =>
      document.addEventListener("securitypolicyviolation", (e) => console.error(`CSP: ${e.violatedDirective} ${e.blockedURI}`)),
    );
    const r = await page.goto(caminho);
    const h = r!.headers();
    for (const [nome, valor] of Object.entries(esperados)) expect(h[nome], nome).toBe(valor);
    await page.waitForLoadState("networkidle");
    expect(violacoes).toEqual([]);
  });
}

test("toda resposta de /api tem nosniff", async ({ request }) => {
  for (const caminho of ["/api/saude", "/api/eu"]) {
    const r = await request.get(caminho);
    expect(r.headers()["x-content-type-options"], caminho).toBe("nosniff");
  }
});
