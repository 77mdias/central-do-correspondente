import { criarEnvioPush } from "./push";

// Envio real da @block65/webcrypto-web-push com chaves geradas aqui; o fetch é um dublê (nenhum serviço é chamado).

const b64url = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");

async function chaves() {
  const vapid = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const aparelho = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const jwk = await crypto.subtle.exportKey("jwk", vapid.privateKey);
  return {
    env: { VAPID_PUBLIC_KEY: b64url(await crypto.subtle.exportKey("raw", vapid.publicKey)), VAPID_PRIVATE_KEY: jwk.d!, VAPID_SUBJECT: "mailto:x@y.z" },
    inscricao: {
      endpoint: "https://push.exemplo.com/abc",
      keys: { p256dh: b64url(await crypto.subtle.exportKey("raw", aparelho.publicKey)), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) },
    },
  };
}

test("sem as chaves VAPID não envia (o lembrete segue só por e-mail)", () => {
  expect(criarEnvioPush({ VAPID_PRIVATE_KEY: undefined, VAPID_PUBLIC_KEY: "", VAPID_SUBJECT: "mailto:x@y.z" })).toBeNull();
  expect(criarEnvioPush({ VAPID_PRIVATE_KEY: "d", VAPID_PUBLIC_KEY: "", VAPID_SUBJECT: "mailto:x@y.z" })).toBeNull();
});

test("pedido em aes128gcm com VAPID (RFC 8291/8292); 201 enviado, 410/404 expirada, 500 falhou", async () => {
  const { env, inscricao } = await chaves();
  const pedidos: { url: string; init: RequestInit }[] = [];
  let status = 201;
  const enviar = criarEnvioPush(env, (async (url: string, init: RequestInit) => {
    pedidos.push({ url, init });
    return new Response(null, { status });
  }) as typeof fetch)!;
  const msg = { titulo: "3 cobranças para hoje", corpo: "Toque para abrir Cobrar hoje.", url: "/e/x/cobrar", tag: "a".repeat(32) };
  expect(await enviar(inscricao, msg)).toBe("enviado");
  const h = new Headers(pedidos[0]!.init.headers);
  expect(pedidos[0]!.url).toBe(inscricao.endpoint);
  expect(h.get("content-encoding")).toBe("aes128gcm");
  expect(h.get("authorization")).toMatch(new RegExp(`^vapid t=.+, k=${env.VAPID_PUBLIC_KEY}$`));
  expect(h.get("ttl")).toBe(String(12 * 3600));
  expect(h.get("topic")).toBe("a".repeat(32));
  // o corpo vai cifrado: o texto da mensagem não aparece
  expect(Buffer.from(pedidos[0]!.init.body as ArrayBuffer).toString("latin1")).not.toContain("cobran");
  status = 410;
  expect(await enviar(inscricao, msg)).toBe("expirada");
  status = 404;
  expect(await enviar(inscricao, msg)).toBe("expirada");
  status = 500;
  expect(await enviar(inscricao, msg)).toBe("falhou");
});
