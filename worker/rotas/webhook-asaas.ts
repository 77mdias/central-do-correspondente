import { Hono } from "hono";
import { z } from "zod";
import { ErroAsaas } from "../asaas";
import { aplicarSituacao, Divergencia, emSistema, lerAsaas, travarConta } from "../assinatura";
import type { AppTipos } from "../contexto";
import { registrarErro } from "../log";

// POST /api/webhooks/asaas (ARQUITETURA §3.1, os 10 requisitos do G-04). O evento só dispara a releitura do Asaas.

export const rotasWebhookAsaas = new Hono<AppTipos>();

/** Eventos que relêem a assinatura; os outros são gravados e ignorados. */
const RELEEM = new Set([
  "PAYMENT_CONFIRMED", "PAYMENT_RECEIVED", "PAYMENT_OVERDUE", "PAYMENT_DELETED", "PAYMENT_RESTORED", "PAYMENT_REFUNDED",
  "PAYMENT_PARTIALLY_REFUNDED", "PAYMENT_REFUND_IN_PROGRESS", "PAYMENT_REFUND_DENIED", "PAYMENT_CHARGEBACK_REQUESTED",
  "SUBSCRIPTION_INACTIVATED", "SUBSCRIPTION_DELETED", "SUBSCRIPTION_UPDATED",
]);

// tolerante a campos novos (passthrough é o padrão do z.object para leitura: as chaves extras só são ignoradas)
const esquemaEvento = z.object({
  id: z.string().min(1).max(200),
  event: z.string().min(1).max(100),
  payment: z.object({ id: z.string().max(100).optional(), subscription: z.string().max(100).nullish() }).nullish(),
  subscription: z.object({ id: z.string().max(100).optional() }).nullish(),
});

/** Comparação em tempo constante e sem vazar o tamanho: compara os SHA-256 dos dois textos. */
export async function tokenConfere(recebido: string | null | undefined, esperado: string | undefined): Promise<boolean> {
  if (!recebido || !esperado) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(recebido)), crypto.subtle.digest("SHA-256", enc.encode(esperado))]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let dif = 0;
  for (let i = 0; i < x.length; i++) dif |= x[i]! ^ y[i]!;
  return dif === 0;
}

rotasWebhookAsaas.post("/webhooks/asaas", async (c) => {
  if (!(await tokenConfere(c.req.header("asaas-access-token"), c.env.ASAAS_WEBHOOK_TOKEN))) return c.json({ erro: "nao_autenticado" }, 401);
  const lido = esquemaEvento.safeParse(await c.req.json().catch(() => null));
  if (!lido.success) return c.json({ erro: "validacao" }, 400);
  const ev = lido.data;
  const pagamentoId = ev.payment?.id ?? null;
  const assinaturaId = ev.payment?.subscription ?? ev.subscription?.id ?? null;

  let resultado = "";
  let conta: string | null = null;
  try {
    await emSistema(c.var.pools.system, async (db) => {
      // idempotência: o id do evento grava na mesma transação da mudança de estado
      const novo = await db.query(
        `insert into eventos_asaas (id, tipo, pagamento_id, assinatura_id) values ($1, $2, $3, $4) on conflict (id) do nothing returning id`,
        [ev.id, ev.event, pagamentoId, assinaturaId],
      );
      if (!novo.rowCount) {
        resultado = "repetido";
        return;
      }
      const fim = (r: string, extra: { status?: string; valor?: number; vencimento?: string; referencia?: string | null } = {}) => {
        resultado = r;
        return db.query(
          `update eventos_asaas set processado_em = now(), resultado = $2, conta_id = $3, status = $4, valor_centavos = $5,
                  vencimento = $6, external_reference = $7 where id = $1`,
          [ev.id, r, conta, extra.status ?? null, extra.valor ?? null, extra.vencimento ?? null, extra.referencia ?? null],
        );
      };
      if (!RELEEM.has(ev.event) || !assinaturaId) return void (await fim("ignorado"));
      // a conta só pelo id da assinatura guardado (nunca e-mail, nome ou documento)
      const achada = await db.query<{ id: string }>("select id from contas where asaas_subscription_id = $1", [assinaturaId]);
      if (!achada.rows[0]) return void (await fim("sem_conta"));
      const dados = await travarConta(db, achada.rows[0].id);
      conta = dados!.id;
      let lida;
      try {
        lida = await lerAsaas(c.var.asaas, dados!);
      } catch (e) {
        if (e instanceof Divergencia) return void (await fim("divergente"));
        throw e;
      }
      const pag = lida.faturas.find((f) => f.id === pagamentoId);
      const r = await aplicarSituacao(db, dados!, lida, "webhook");
      await fim(r.mudou ? "aplicado" : "sem_mudanca", {
        status: pag?.status,
        valor: pag ? Math.round(pag.value * 100) : undefined,
        vencimento: pag?.dueDate,
        referencia: lida.assinatura.externalReference,
      });
    });
  } catch (e) {
    // Asaas fora ou banco: rollback (o evento não fica gravado) e 500; o Asaas reenvia
    registrarErro(e instanceof ErroAsaas ? `webhook asaas: ${e.operacao} ${e.status}` : "webhook asaas", e, { conta });
    return c.json({ erro: "interno" }, 500);
  }
  // log só com id do evento, tipo, conta e resultado (nunca payload, documento, e-mail ou token)
  console.log({ onde: "webhook asaas", evento: ev.id.slice(0, 100), tipo: ev.event.slice(0, 100), conta, resultado });
  return c.json({ ok: true });
});
