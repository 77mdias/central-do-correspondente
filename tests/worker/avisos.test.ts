import type { MensagemPush } from "../../worker/push";
import { linha, poolOwner } from "../db/ajudantes";
import { appDeTeste, gestorComEscritorio } from "./ajudantes";

// Avisos (RF-35, D-45): inscrição de push do aparelho e preferência do e-mail diário, por membro.

const inscricao = (n: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}-${Math.random().toString(36).slice(2)}`, keys: { p256dh: "chave-p256dh", auth: "chave-auth" } });

test("inscrever guarda o aparelho para a pessoa da sessão; remover apaga só a própria", async () => {
  const { req } = appDeTeste();
  const g = await gestorComEscritorio(req);
  const i = inscricao("a");
  expect((await req("/api/push/inscrever", { body: i, cookie: g.cookie })).status).toBe(204);
  expect(await linha("select usuario_id as u, chaves from push_inscricoes where endpoint = $1", [i.endpoint])).toEqual({ u: g.usuarioId, chaves: i.keys });
  // o mesmo aparelho com outra conta logada passa a ser dela
  const outro = await gestorComEscritorio(req);
  expect((await req("/api/push/inscrever", { body: i, cookie: outro.cookie })).status).toBe(204);
  expect(await linha("select usuario_id as u from push_inscricoes where endpoint = $1", [i.endpoint])).toEqual({ u: outro.usuarioId });
  // a primeira pessoa não apaga o que não é dela (RLS)
  expect((await req("/api/push/inscrever", { method: "DELETE", body: { endpoint: i.endpoint }, cookie: g.cookie })).status).toBe(204);
  expect(await linha("select count(*)::int as n from push_inscricoes where endpoint = $1", [i.endpoint])).toEqual({ n: 1 });
  expect((await req("/api/push/inscrever", { method: "DELETE", body: { endpoint: i.endpoint }, cookie: outro.cookie })).status).toBe(204);
  expect(await linha("select count(*)::int as n from push_inscricoes where endpoint = $1", [i.endpoint])).toEqual({ n: 0 });
});

test("inscrição recusada: sem sessão 401, endpoint que não é https 400", async () => {
  const { req } = appDeTeste();
  expect((await req("/api/push/inscrever", { body: inscricao("x") })).status).toBe(401);
  const g = await gestorComEscritorio(req);
  expect((await req("/api/push/inscrever", { body: { ...inscricao("x"), endpoint: "http://fcm.googleapis.com/x" }, cookie: g.cookie })).status).toBe(400);
  // só os serviços de push dos navegadores: o Worker nunca manda pedido para uma URL qualquer (Sentinel, #60)
  for (const endpoint of ["https://exemplo.com/push", "https://fcm.googleapis.com.evil.com/x", "https://evil.com/?h=push.apple.com"])
    expect((await req("/api/push/inscrever", { body: { ...inscricao("x"), endpoint }, cookie: g.cookie })).status, endpoint).toBe(400);
  for (const endpoint of ["https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/x", "https://wns2-par02p.notify.windows.com/w/?token=x"])
    expect((await req("/api/push/inscrever", { body: { ...inscricao("x"), endpoint }, cookie: g.cookie })).status, endpoint).toBe(204);
});

test("no máximo 10 aparelhos por pessoa: o mais antigo sai", async () => {
  const { req } = appDeTeste();
  const g = await gestorComEscritorio(req);
  const primeira = inscricao("velho");
  await req("/api/push/inscrever", { body: primeira, cookie: g.cookie });
  await poolOwner.query("update push_inscricoes set criado_em = now() - interval '1 day' where endpoint = $1", [primeira.endpoint]);
  for (let n = 0; n < 10; n++) await req("/api/push/inscrever", { body: inscricao(`n${n}`), cookie: g.cookie });
  expect(await linha("select count(*)::int as n from push_inscricoes where usuario_id = $1", [g.usuarioId])).toEqual({ n: 10 });
  expect(await linha("select count(*)::int as n from push_inscricoes where endpoint = $1", [primeira.endpoint])).toEqual({ n: 0 });
});

test("preferência do e-mail: lê e grava a do próprio membro; fora da conta, 404", async () => {
  const { req } = appDeTeste();
  const g = await gestorComEscritorio(req);
  const url = `/api/contas/${g.contaId}/preferencias`;
  expect(await (await req(url, { cookie: g.cookie })).json()).toEqual({ lembreteEmail: true });
  expect(await (await req(url, { method: "PUT", body: { lembreteEmail: false }, cookie: g.cookie })).json()).toEqual({ lembreteEmail: false });
  expect(await (await req(url, { cookie: g.cookie })).json()).toEqual({ lembreteEmail: false });
  const outro = await gestorComEscritorio(req);
  expect((await req(url, { cookie: outro.cookie })).status).toBe(404);
  expect((await req(url, { method: "PUT", body: { lembreteEmail: true }, cookie: outro.cookie })).status).toBe(404);
  expect((await req(url, { method: "PUT", body: { lembreteEmail: "sim" }, cookie: g.cookie })).status).toBe(400);
});

test("desligar o e-mail funciona com a conta em modo leitura (M-6)", async () => {
  const { req } = appDeTeste();
  const g = await gestorComEscritorio(req);
  await poolOwner.query("update contas set status_assinatura = 'suspensa', ativa_ate = null where id = $1", [g.contaId]);
  const r = await req(`/api/contas/${g.contaId}/preferencias`, { method: "PUT", body: { lembreteEmail: false }, cookie: g.cookie });
  expect(r.status).toBe(200);
});

test("teste de push: manda para os aparelhos da pessoa, 1 por minuto", async () => {
  const enviados: MensagemPush[] = [];
  const { req } = appDeTeste({}, { enviarPush: async (_i, m) => (enviados.push(m), "enviado") });
  const g = await gestorComEscritorio(req);
  await req("/api/push/inscrever", { body: inscricao("t"), cookie: g.cookie });
  const r = await req("/api/push/teste", { method: "POST", cookie: g.cookie });
  expect(await r.json()).toEqual({ enviados: 1 });
  expect(enviados[0]).toMatchObject({ url: "/" });
  expect((await req("/api/push/teste", { method: "POST", cookie: g.cookie })).status).toBe(429);
});

test("sem chave VAPID: teste responde 503 e a chave pública vem vazia", async () => {
  const { req } = appDeTeste();
  const g = await gestorComEscritorio(req);
  expect((await req("/api/push/teste", { method: "POST", cookie: g.cookie })).status).toBe(503);
  expect(await (await req("/api/push/chave", { cookie: g.cookie })).json()).toEqual({ chave: "" });
});
