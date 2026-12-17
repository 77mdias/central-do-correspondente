import { describe, expect, it } from "vitest";
import { emailAvisoAnexos, emailVerificacao, emailVolumeTelemetria } from "./emails";

describe("e-mails em HTML", () => {
  it("escapa nome e endereço no HTML e mantém o link no texto puro", () => {
    const url = "https://app.exemplo/api/auth/verify-email?token=a.b&callbackURL=/entrar";
    const e = emailVerificacao(url, `<b>Ana</b> "x"`);
    expect(e.html).toContain("Olá, &lt;b&gt;Ana&lt;/b&gt; &quot;x&quot;!");
    expect(e.html).not.toContain("<b>Ana");
    expect(e.html).toContain('href="https://app.exemplo/api/auth/verify-email?token=a.b&amp;callbackURL=/entrar"');
    expect(e.html).toContain("Confirmar meu e-mail");
    expect(e.texto).toContain(`Confirmar meu e-mail:\n${url}`);
    expect(e.texto.startsWith(`Olá, <b>Ana</b> "x"!`)).toBe(true);
  });

  it("lista em várias linhas vira <br> no HTML", () => {
    const e = emailAvisoAnexos("Ana", "Escritório", [{ nome: "João", data: "01/02" }, { nome: "Maria", data: "03/02" }], "https://app.exemplo/e/1/clientes");
    expect(e.html).toContain("• João: 01/02<br>• Maria: 03/02");
    expect(e.texto).toContain("• João: 01/02\n• Maria: 03/02");
  });

  it("e-mail interno sai sem saudação e sem botão", () => {
    const e = emailVolumeTelemetria("17/12/2026", 5, 9);
    expect(e.texto.startsWith("A rotina diária")).toBe(true);
    expect(e.html).not.toContain("Olá");
    expect(e.html).not.toContain("Se o botão não abrir");
  });
});
