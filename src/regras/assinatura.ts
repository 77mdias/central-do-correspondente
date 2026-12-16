import type { StatusAssinatura } from "../tipos-api";
import { diasAte, somarDias } from "./datas";

// Situação da conta a partir do que a API do Asaas diz (assinatura + faturas). O webhook, a reconciliação diária,
// o "Já paguei", o cancelamento e a troca de plano só releem o Asaas e aplicam esta função: o status nunca vem do
// corpo do webhook nem da ordem em que os eventos chegam.

/** Dias de escrita depois do vencimento em aberto (RN-16). Igual ao `hoje_br() - 7` da `conta_ativa`. */
export const TOLERANCIA_ATRASO_DIAS = 7;
/** Suspensa ou cortesia vencida há este tanto de dias passa a cancelada (ARQUITETURA §3.7). */
export const DIAS_PARA_CONVERSAO = 90;
/** Arrependimento: dias depois da confirmação do primeiro pagamento (CDC art. 49). */
export const DIAS_DESISTENCIA = 7;
/** Primeira versão dos termos que prevê a conversão em cancelada (Termos 5, 7 e 9; Política 6). */
export const TERMOS_COM_CONVERSAO = "2026-12-v2";

/** Campos da assinatura do Asaas que importam aqui. */
export type AssinaturaAsaas = { status: "ACTIVE" | "INACTIVE" | "EXPIRED"; deleted: boolean };
/** Campos de uma fatura (payment) do Asaas que importam aqui. Datas em `AAAA-MM-DD`. */
export type FaturaAsaas = {
  status: string;
  dueDate: string;
  id?: string;
  value?: number;
  billingType?: string;
  invoiceUrl?: string;
  confirmedDate?: string | null;
  paymentDate?: string | null;
  clientPaymentDate?: string | null;
};

const PAGA = new Set(["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"]);
const EM_ESTORNO = new Set(["REFUND_REQUESTED", "REFUND_IN_PROGRESS"]);
export const ehPaga = (f: FaturaAsaas) => PAGA.has(f.status);

export type Situacao = { status: StatusAssinatura; vencimentoEmAberto: string | null; convertida?: true };

/** Aceitou os termos que preveem a conversão (`AAAA-MM-vN` a partir de 2026-12-v2). */
export function aceitouConversao(versao: string | null | undefined): boolean {
  // shortcut: comparação de texto; vale enquanto o número da versão no mês tiver um dígito
  return !!versao && /^\d{4}-\d{2}-v\d+$/.test(versao) && versao >= TERMOS_COM_CONVERSAO;
}

function daApi(assinatura: AssinaturaAsaas, faturas: FaturaAsaas[], acessoAte: string | null, hoje: string): Situacao {
  if (assinatura.deleted) return { status: "cancelada", vencimentoEmAberto: null };
  if (assinatura.status === "INACTIVE") {
    return { status: acessoAte !== null && hoje <= acessoAte ? "ativa" : "cancelada", vencimentoEmAberto: null };
  }
  // quem nunca pagou fica pendente, mesmo com a primeira fatura vencida (senão ganharia 7 dias de escrita);
  // estorno e chargeback tiram a fatura de "paga"
  if (!faturas.some(ehPaga)) return { status: "pendente", vencimentoEmAberto: null };
  const vencidas = faturas
    .filter((f) => f.status === "OVERDUE" || (f.status === "PENDING" && f.dueDate < hoje))
    .map((f) => f.dueDate)
    .sort();
  const maisAntiga = vencidas[0];
  if (maisAntiga === undefined) return { status: "ativa", vencimentoEmAberto: null };
  const atraso = -diasAte(maisAntiga, hoje);
  return { status: atraso <= TOLERANCIA_ATRASO_DIAS ? "em_atraso" : "suspensa", vencimentoEmAberto: maisAntiga };
}

/**
 * `assinatura` nula: conta sem assinatura no Asaas (cortesia); aí só a conversão importa.
 * Conversão (§3.7): suspensa (desde `vencimento + 8`) ou cortesia vencida sem assinatura (desde `ativaAte + 1`) há
 * 90 dias ou mais vira cancelada, só se o gestor aceitou os termos v2 e sem cortesia em vigor. Os 90 dias contam no
 * máximo desde o dia do aceite: quem já estava em modo leitura antes da v2 não é convertido logo depois de aceitar.
 */
export function situacaoAssinatura({ assinatura, faturas, acessoAte, hoje, ativaAte = null, termosVersaoGestor = null, termosAceitosEmGestor = null }: {
  assinatura: AssinaturaAsaas | null;
  faturas: FaturaAsaas[];
  /** `contas.acesso_ate`: fim do período pago quando o cancelamento está agendado. */
  acessoAte: string | null;
  hoje: string;
  /** `contas.ativa_ate` (cortesia). */
  ativaAte?: string | null;
  /** Versão dos termos aceita pelo gestor. */
  termosVersaoGestor?: string | null;
  /** Dia (AAAA-MM-DD, Brasília) do aceite dessa versão. */
  termosAceitosEmGestor?: string | null;
}): Situacao {
  const s = assinatura ? daApi(assinatura, faturas, acessoAte, hoje) : { status: "pendente" as const, vencimentoEmAberto: null };
  if (s.status === "cancelada" || !aceitouConversao(termosVersaoGestor) || (ativaAte !== null && ativaAte >= hoje)) return s;
  let inicio: string | null = null;
  if (s.status === "suspensa") inicio = somarDias(s.vencimentoEmAberto!, TOLERANCIA_ATRASO_DIAS + 1);
  else if (!assinatura && ativaAte !== null) inicio = somarDias(ativaAte, 1);
  // cortesia que acabou depois do início do modo leitura: conta a partir do fim dela
  if (inicio !== null && ativaAte !== null && ativaAte >= inicio) inicio = somarDias(ativaAte, 1);
  if (inicio !== null && termosAceitosEmGestor !== null && termosAceitosEmGestor > inicio) inicio = termosAceitosEmGestor;
  if (inicio !== null && -diasAte(inicio, hoje) >= DIAS_PARA_CONVERSAO) return { status: "cancelada", vencimentoEmAberto: null, convertida: true };
  return s;
}

/** `AAAA-MM-DD` + 1 mês (dia 31 vira o último dia do mês seguinte). */
export function somarMes(dia: string): string {
  const [a, m, d] = dia.split("-").map(Number) as [number, number, number];
  const ultimo = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

/** Fim do período pago: vencimento da última fatura paga + 1 mês − 1 dia. Nulo sem fatura paga. */
export function fimPeriodoPago(faturas: FaturaAsaas[]): string | null {
  const ultima = faturas.filter(ehPaga).map((f) => f.dueDate).sort().at(-1);
  return ultima ? somarDias(somarMes(ultima), -1) : null;
}

const dataPagamento = (f: FaturaAsaas) => f.confirmedDate ?? f.paymentDate ?? f.clientPaymentDate ?? null;

/** Dia da confirmação do primeiro pagamento (inclusive os já estornados). */
export function primeiroPagamentoEm(faturas: FaturaAsaas[]): string | null {
  return faturas.map(dataPagamento).filter((d): d is string => !!d).sort()[0] ?? null;
}

/** Arrependimento: até 7 dias da confirmação do primeiro pagamento. */
export const podeDesistir = (primeiro: string | null, hoje: string) => primeiro !== null && -diasAte(primeiro, hoje) <= DIAS_DESISTENCIA;

/** Situação de uma fatura como a tela mostra. */
export function statusFatura(f: FaturaAsaas, hoje: string): "em_aberto" | "vencida" | "paga" | "estornada" {
  if (ehPaga(f)) return "paga";
  if (f.status === "REFUNDED" || EM_ESTORNO.has(f.status)) return "estornada";
  return f.status === "OVERDUE" || f.dueDate < hoje ? "vencida" : "em_aberto";
}

/** Estado do estorno pedido na desistência, lido das faturas. Nulo: nenhum estorno. */
export function estornoDasFaturas(faturas: FaturaAsaas[]): "em_processamento" | "estornado" | null {
  if (faturas.some((f) => EM_ESTORNO.has(f.status))) return "em_processamento";
  return faturas.some((f) => f.status === "REFUNDED") ? "estornado" : null;
}

/** Forma de pagamento para a telemetria (nunca dado do pagador). */
export function formaPagamento(billingType: string | undefined): "cartao" | "pix" | "boleto" | null {
  return billingType === "CREDIT_CARD" ? "cartao" : billingType === "PIX" ? "pix" : billingType === "BOLETO" ? "boleto" : null;
}
