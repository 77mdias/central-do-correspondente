import { buildPushPayload } from "@block65/webcrypto-web-push";
import type { Env } from "./env";

/** Inscrição guardada em `push_inscricoes` (formato do `PushSubscription.toJSON()`). */
export type InscricaoPush = { endpoint: string; keys: { p256dh: string; auth: string } };

/** O que a notificação mostra: só quantidade e link (Guardião; sem nome, CPF, valor nem escritório). */
export type MensagemPush = { titulo: string; corpo: string; url: string; tag?: string };

/** `expirada`: o serviço de push respondeu 404/410 e a inscrição deve ser apagada. */
export type ResultadoPush = "enviado" | "expirada" | "falhou";
export type EnviarPush = (inscricao: InscricaoPush, mensagem: MensagemPush) => Promise<ResultadoPush>;

/**
 * Web Push com VAPID (RFC 8292) e payload cifrado em aes128gcm (RFC 8291), pela @block65/webcrypto-web-push, que usa
 * só WebCrypto (Workers) e é aceita pela Apple. Chaves em base64url: a pública (65 bytes, a mesma do navegador) e a
 * privada (o componente `d`). Sem as duas, não envia: o lembrete segue só por e-mail.
 */
export function criarEnvioPush(env: Pick<Env, "VAPID_PRIVATE_KEY" | "VAPID_PUBLIC_KEY" | "VAPID_SUBJECT">, f: typeof fetch = fetch): EnviarPush | null {
  if (!env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY) return null;
  const vapid = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  return async (inscricao, mensagem) => {
    const pedido = await buildPushPayload(
      // o lembrete vale para o dia; uma notificação nova do mesmo escritório troca a que ainda não chegou
      { data: mensagem, options: { ttl: 12 * 3600, urgency: "normal", ...(mensagem.tag ? { topic: mensagem.tag } : {}) } },
      { endpoint: inscricao.endpoint, expirationTime: null, keys: inscricao.keys },
      vapid,
    );
    // serviço de push lento não segura o laço do cron: 10 s e desiste (conta como falha)
    const r = await f(inscricao.endpoint, { ...pedido, signal: AbortSignal.timeout(10_000) });
    if (r.status === 404 || r.status === 410) return "expirada";
    return r.ok ? "enviado" : "falhou";
  };
}
