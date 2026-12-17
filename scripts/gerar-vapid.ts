// pnpm vapid:gerar — gera um par de chaves VAPID (P-256) para o lembrete diário por push (RF-35, D-45).
// Rode no seu terminal, uma vez por ambiente (produção e desenvolvimento têm pares diferentes):
//   - a PÚBLICA vai em `VAPID_PUBLIC_KEY` nos `vars` do `wrangler.jsonc` (não é segredo; o navegador usa);
//   - a PRIVADA vai como segredo `VAPID_PRIVATE_KEY` no Worker (painel da Cloudflare) e no CriptEnv. Nunca no repositório.
// Trocar o par invalida as inscrições de push existentes: cada aparelho precisa ativar de novo.

const b64url = (b: ArrayBuffer) => Buffer.from(new Uint8Array(b)).toString("base64url");

const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publica = b64url(await crypto.subtle.exportKey("raw", par.publicKey));
const privada = (await crypto.subtle.exportKey("jwk", par.privateKey)).d!;

console.log(`VAPID_PUBLIC_KEY  (wrangler.jsonc, pública):\n${publica}\n`);
console.log(`VAPID_PRIVATE_KEY (segredo do Worker e CriptEnv, NÃO compartilhe):\n${privada}`);

export {};
