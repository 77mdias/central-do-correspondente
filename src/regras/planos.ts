export type Plano = "simples" | "com_corretores";

export const PLANOS: Record<Plano, { nome: string; precoCentavos: number }> = {
  simples: { nome: "Simples", precoCentavos: 14900 },
  com_corretores: { nome: "Com corretores", precoCentavos: 25000 },
};

/**
 * Versão dos termos aceita no cadastro, no convite e no novo aceite (RF-67). "rascunho-1" foi o texto provisório
 * da fase 1; "v1" o texto da fase 3; "2026-12-v2" o da cobrança (fase 4), aprovado pelos sócios em 2026-12-15
 * (P-12); "2026-12-v3" com os preços de R$ 149 e R$ 250 e sem boleto (D-44). Mudar a versão pede novo aceite a todos.
 * A partir da v2 o formato é `AAAA-MM-vN` (assinatura.ts).
 */
export const TERMOS_VERSAO = "2026-12-v3";

/** Data em que a versão atual dos termos passou a valer (aparece no topo dos termos e da política). */
export const TERMOS_VIGENTES_DESDE = "17/12/2026";
