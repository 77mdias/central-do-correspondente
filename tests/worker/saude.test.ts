import { criarApp } from "../../worker/app";
import { TEST_ENV } from "../test-env";

test("GET /api/saude responde ok", async () => {
  const r = await criarApp().request("/api/saude", {}, TEST_ENV);
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true });
});

test("toda resposta de /api tem nosniff, inclusive 404", async () => {
  for (const caminho of ["/api/saude", "/api/nao-existe", "/api/eu"]) {
    const r = await criarApp().request(caminho, {}, TEST_ENV);
    expect(r.headers.get("x-content-type-options"), caminho).toBe("nosniff");
  }
});
