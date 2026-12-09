import type { StatusAssinatura } from "../tipos-api";
import { diasAte } from "./datas";

// Situação da conta a partir do que a API do Asaas diz (assinatura + faturas). O webhook, a reconciliação diária,
// o "Já paguei", o cancelamento e a troca de plano só releem o Asaas e aplicam esta função: o status nunca vem do
// corpo do webhook nem da ordem em que os eventos chegam.

/** Dias de escrita depois do vencimento em aberto (RN-16). Igual ao `hoje_br() - 7` da `conta_ativa`. */
export const TOLERANCIA_ATRASO_DIAS = 7;

/** Campos da assinatura do Asaas que importam aqui. */
export type AssinaturaAsaas = { status: "ACTIVE" | "INACTIVE" | "EXPIRED"; deleted: boolean };
/** Campos de uma fatura (payment) do Asaas que importam aqui. `dueDate` em `AAAA-MM-DD`. */
export type FaturaAsaas = { status: string; dueDate: string };

const PAGA = new Set(["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"]);

export type Situacao = { status: StatusAssinatura; vencimentoEmAberto: string | null };

export function situacaoAssinatura({ assinatura, faturas, acessoAte, hoje }: {
  assinatura: AssinaturaAsaas;
  faturas: FaturaAsaas[];
  /** `contas.acesso_ate`: fim do período pago quando o cancelamento está agendado. */
  acessoAte: string | null;
  hoje: string;
}): Situacao {
  if (assinatura.deleted) return { status: "cancelada", vencimentoEmAberto: null };
  if (assinatura.status === "INACTIVE") {
    return { status: acessoAte !== null && hoje <= acessoAte ? "ativa" : "cancelada", vencimentoEmAberto: null };
  }
  // quem nunca pagou fica pendente, mesmo com a primeira fatura vencida (senão ganharia 7 dias de escrita);
  // estorno e chargeback tiram a fatura de "paga"
  if (!faturas.some((f) => PAGA.has(f.status))) return { status: "pendente", vencimentoEmAberto: null };
  const vencidas = faturas
    .filter((f) => f.status === "OVERDUE" || (f.status === "PENDING" && f.dueDate < hoje))
    .map((f) => f.dueDate)
    .sort();
  const maisAntiga = vencidas[0];
  if (maisAntiga === undefined) return { status: "ativa", vencimentoEmAberto: null };
  const atraso = -diasAte(maisAntiga, hoje);
  return { status: atraso <= TOLERANCIA_ATRASO_DIAS ? "em_atraso" : "suspensa", vencimentoEmAberto: maisAntiga };
}
