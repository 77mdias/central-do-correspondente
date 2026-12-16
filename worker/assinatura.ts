import type { Pool, PoolClient } from "pg";
import { type FaturaAsaas, formaPagamento, situacaoAssinatura } from "../src/regras/assinatura";
import { PLANOS, type Plano } from "../src/regras/planos";
import type { StatusAssinatura } from "../src/tipos-api";
import type { Asaas, AssinaturaLida } from "./asaas";
import { registrarErro } from "./log";
import { registrarEvento } from "./telemetria";

// Releitura do Asaas e gravação da situação da conta (ARQUITETURA §3). Tudo como app_system, sempre com a linha
// da conta travada e sempre pelos ids guardados nela: nada vem do corpo do webhook nem do navegador.

/** Transação como app_system. */
export async function emSistema<T>(pool: Pool, fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("begin");
    const r = await fn(db);
    await db.query("commit");
    return r;
  } catch (e) {
    await db.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    db.release();
  }
}

export type ContaCobranca = {
  id: string;
  plano: Plano;
  status: StatusAssinatura;
  vencimentoEmAberto: string | null;
  acessoAte: string | null;
  ativaAte: string | null;
  cancelamentoPedidoEm: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  criadoEm: string;
  hoje: string;
  termosVersaoGestor: string | null;
  /** Dia (Brasília) em que o gestor aceitou os termos atuais: a conversão não conta dias de antes do aceite. */
  termosAceitosEmGestor: string | null;
};

/** Trava a linha da conta e lê o que a cobrança precisa. Null se a conta não existe. */
export async function travarConta(db: PoolClient, conta: string): Promise<ContaCobranca | null> {
  const r = await db.query<ContaCobranca>(
    `select c.id, c.plano, c.status_assinatura as status, c.vencimento_em_aberto::text as "vencimentoEmAberto",
            c.acesso_ate::text as "acessoAte", c.ativa_ate::text as "ativaAte", c.cancelamento_pedido_em as "cancelamentoPedidoEm",
            c.asaas_customer_id as "customerId", c.asaas_subscription_id as "subscriptionId", c.criado_em as "criadoEm",
            hoje_br()::text as hoje,
            (select u."termosVersao" from membros m join "user" u on u.id = m.usuario_id
              where m.conta_id = c.id and m.perfil = 'gestor' order by m.criado_em limit 1) as "termosVersaoGestor",
            (select (u."termosAceitosEm" at time zone 'America/Sao_Paulo')::date::text from membros m join "user" u on u.id = m.usuario_id
              where m.conta_id = c.id and m.perfil = 'gestor' order by m.criado_em limit 1) as "termosAceitosEmGestor"
       from contas c where c.id = $1 for update of c`,
    [conta],
  );
  return r.rows[0] ?? null;
}

/** A assinatura lida não é a desta conta (cliente, id ou referência diferentes): nada muda. */
export class Divergencia extends Error {}

const MENOR_PRECO = Math.min(...Object.values(PLANOS).map((p) => p.precoCentavos));

export type Releitura = { assinatura: AssinaturaLida; faturas: (FaturaAsaas & { id: string; value: number })[] };

/** Lê assinatura e faturas pelos ids guardados e confere que são desta conta (G-04 item 2). */
export async function lerAsaas(asaas: Asaas, conta: ContaCobranca): Promise<Releitura> {
  const id = conta.subscriptionId!;
  const [assinatura, faturas] = await Promise.all([asaas.assinatura(id), asaas.faturas(id)]);
  if (!assinatura.deleted && (assinatura.id !== id || assinatura.customer !== conta.customerId || assinatura.externalReference !== conta.id)) {
    throw new Divergencia();
  }
  // pagamento abaixo do menor plano não ativa: suspeito, vai para o log (o valor não é comparado com o plano atual,
  // porque depois de uma troca a fatura já gerada fica com o valor antigo)
  for (const f of faturas) {
    if (["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"].includes(f.status) && Math.round(f.value * 100) < MENOR_PRECO) {
      registrarErro("asaas: pagamento abaixo do menor plano", new Error("pagamento suspeito"), { conta: conta.id });
      f.status = "SUSPEITO";
    }
  }
  return { assinatura, faturas };
}

export type Causa = "webhook" | "reconciliacao";

/**
 * Aplica a situação calculada (função pura) e registra a telemetria. Sem assinatura, só a conversão (cortesia
 * vencida) pode mudar algo. `converter`: só a rotina diária converte (ela manda o e-mail e cancela no Asaas).
 */
export async function aplicarSituacao(
  db: PoolClient,
  conta: ContaCobranca,
  lida: Releitura | null,
  causa: Causa,
  { converter = false } = {},
): Promise<{ status: StatusAssinatura; mudou: boolean; convertida: boolean }> {
  const s = situacaoAssinatura({
    assinatura: lida?.assinatura ?? null,
    faturas: lida?.faturas ?? [],
    acessoAte: conta.acessoAte,
    hoje: conta.hoje,
    ativaAte: conta.ativaAte,
    termosVersaoGestor: converter ? conta.termosVersaoGestor : null,
    termosAceitosEmGestor: conta.termosAceitosEmGestor,
  });
  const semMudanca = { status: conta.status, mudou: false, convertida: false };
  if (!lida && !s.convertida) return semMudanca;
  if (s.status === conta.status && s.vencimentoEmAberto === conta.vencimentoEmAberto && !s.convertida) return semMudanca;
  if (s.convertida) await db.query("select agendar_cancelamento($1, hoje_br())", [conta.id]); // exclusão = hoje + 90
  await db.query("select aplicar_situacao_assinatura($1, $2::status_assinatura, $3::date)", [conta.id, s.status, s.vencimentoEmAberto]);
  if (s.status !== conta.status) {
    await registrarEvento(db, "status_conta_mudou", conta.id, { de: conta.status, para: s.status, causa });
    if (conta.status === "pendente" && s.status === "ativa") {
      const paga = lida!.faturas.find((f) => ["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"].includes(f.status));
      await registrarEvento(db, "assinatura_ativada", conta.id, {
        plano: conta.plano,
        forma: formaPagamento(paga?.billingType),
        segundos_desde_cadastro: Math.max(0, Math.round((Date.now() - new Date(conta.criadoEm).getTime()) / 1000)),
        // conta que já teve cortesia (painel ou conta:liberar) começou pelas mãos do Jean
        ativada_sem_dev: !conta.ativaAte,
      });
    }
  }
  return { status: s.status, mudou: true, convertida: !!s.convertida };
}

/** Trava, relê o Asaas e aplica, numa transação ("Já paguei" e reconciliação de uma conta). */
export async function reconciliarConta(pool: Pool, asaas: Asaas, contaId: string, causa: Causa, opcoes: { converter?: boolean } = {}) {
  return emSistema(pool, async (db) => {
    const conta = await travarConta(db, contaId);
    if (!conta) return null;
    const lida = conta.subscriptionId ? await lerAsaas(asaas, conta) : null;
    return { conta, lida, ...(await aplicarSituacao(db, conta, lida, causa, opcoes)) };
  });
}
