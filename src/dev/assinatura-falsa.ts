// Só em desenvolvimento (import dinâmico atrás de import.meta.env.DEV): respostas falsas das rotas da assinatura,
// no formato dos esquemas de src/regras/esquemas.ts, enquanto o PR 2 do Backend não existe. Apagar com o PR 2.
// Estado escolhido por `?assinatura=<estado>` na URL (guardado na aba): aguardando, ativa, simples, em_atraso,
// suspensa, agendado, cancelada, desistencia, desistencia_boleto, erro_asaas.
import { ErroApi } from "@/api";
import { hojeBr, somarDias } from "@/regras/datas";
import { PLANOS } from "@/regras/planos";

type Estado = "aguardando" | "ativa" | "simples" | "em_atraso" | "suspensa" | "agendado" | "cancelada" | "desistencia" | "desistencia_boleto" | "erro_asaas";
const FATURA = "https://sandbox.asaas.com/i/falsa";

function lerEstado(): Estado {
  const daUrl = new URLSearchParams(location.search).get("assinatura");
  try {
    if (daUrl) sessionStorage.setItem("assinatura-falsa", daUrl);
    return (sessionStorage.getItem("assinatura-falsa") as Estado | null) ?? "ativa";
  } catch {
    return (daUrl as Estado | null) ?? "ativa";
  }
}

function guardar(e: Estado) {
  try {
    sessionStorage.setItem("assinatura-falsa", e);
  } catch {
    /* sem armazenamento: o estado só não muda */
  }
}

let conferencias = 0;

function assinatura(e: Estado) {
  const hoje = hojeBr();
  const plano = e === "simples" ? "simples" : "com_corretores";
  const valorCentavos = PLANOS[plano].precoCentavos;
  const pago = { vencimento: somarDias(hoje, -5), valorCentavos, status: "paga" as const, url: FATURA };
  const base = {
    plano,
    status: "ativa" as "pendente" | "ativa" | "em_atraso" | "suspensa" | "cancelada",
    valorCentavos,
    documentoMascarado: "***.***.789-09",
    proximoVencimento: somarDias(hoje, 26) as string | null,
    ultimaFatura: pago as { vencimento: string; valorCentavos: number; status: "em_aberto" | "vencida" | "paga" | "estornada"; url: string } | null,
    canceladaEm: null as string | null,
    acessoAte: null as string | null,
    primeiroPagamentoEm: somarDias(hoje, -5) as string | null,
    podeDesistir: true,
    estorno: null as { status: "em_processamento" | "estornado" | "recusado"; url?: string } | null,
  };
  switch (e) {
    case "aguardando":
    case "erro_asaas":
      return { ...base, status: "pendente", proximoVencimento: null, ultimaFatura: null, primeiroPagamentoEm: null, podeDesistir: false };
    case "ativa":
    case "simples":
      return base;
    case "em_atraso":
      return { ...base, status: "em_atraso", podeDesistir: false, ultimaFatura: { ...pago, vencimento: somarDias(hoje, -3), status: "vencida" } };
    case "suspensa":
      return { ...base, status: "suspensa", podeDesistir: false, ultimaFatura: { ...pago, vencimento: somarDias(hoje, -10), status: "vencida" } };
    case "agendado":
      return { ...base, podeDesistir: false, canceladaEm: new Date().toISOString(), acessoAte: somarDias(hoje, 25), proximoVencimento: null };
    case "cancelada":
      return { ...base, status: "cancelada", podeDesistir: false, canceladaEm: new Date(Date.now() - 40 * 864e5).toISOString(), acessoAte: somarDias(hoje, -10), proximoVencimento: null };
    case "desistencia":
    case "desistencia_boleto":
      return {
        ...base,
        status: "cancelada",
        podeDesistir: false,
        proximoVencimento: null,
        canceladaEm: new Date().toISOString(),
        ultimaFatura: { ...pago, status: "estornada" },
        estorno: e === "desistencia" ? { status: "em_processamento" } : { status: "em_processamento", url: "https://sandbox.asaas.com/estorno/falso" },
      };
  }
}

export function responder(caminho: string, init: { method?: string; body?: unknown }): unknown {
  const e = lerEstado();
  const acao = caminho.split("/assinatura")[1] ?? "";
  if (!init.method && init.body === undefined) return assinatura(e);
  if (acao === "") {
    if (e === "erro_asaas") throw new ErroApi(502, "asaas_indisponivel");
    if (e === "cancelada") guardar("aguardando");
    return { faturaUrl: FATURA };
  }
  if (acao === "/conferir") {
    conferencias += 1; // a segunda conferência "confirma" o pagamento
    if (e === "aguardando" && conferencias >= 2) guardar("ativa");
    return { status: assinatura(lerEstado()).status };
  }
  if (acao === "/plano") {
    const plano = (init.body as { plano: string }).plano;
    guardar(plano === "simples" ? "simples" : "ativa");
    return { plano, desativados: plano === "simples" ? 2 : 0 };
  }
  if (acao === "/cancelar") {
    guardar("agendado");
    return { acessoAte: somarDias(hojeBr(), 25) };
  }
  if (acao === "/retomar") {
    guardar("ativa");
    return { status: "ativa" };
  }
  if (acao === "/desistir") {
    guardar("desistencia");
    return { estorno: { status: "em_processamento" } };
  }
  throw new ErroApi(404, "nao_encontrado");
}
