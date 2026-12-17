import type { AssinaturaAsaas, FaturaAsaas } from "../src/regras/assinatura";
import { urlAsaas } from "../src/regras/esquemas";
import type { Env } from "./env";

// Cliente mínimo da API v3 do Asaas (ARQUITETURA §2). O `fetch` vem por injeção: testes e CI usam um dublê e
// nunca chamam o Asaas. Nada do corpo das respostas vai para log (pode ter dado do pagador).

/** Erro do Asaas: `status` 0 = sem configuração ou rede. Nas rotas vira 502/503. */
export class ErroAsaas extends Error {
  constructor(public operacao: string, public status: number) {
    super(`asaas ${operacao}: HTTP ${status}`);
  }
}

export type AssinaturaLida = AssinaturaAsaas & { id: string; customer: string; externalReference: string | null; value: number; nextDueDate: string; billingType?: string };

/** Formas que o app pede ao Asaas (D-44: sem boleto). */
export type FormaAsaas = "CREDIT_CARD" | "PIX";
export const formaAsaas = (forma: "cartao" | "pix"): FormaAsaas => (forma === "pix" ? "PIX" : "CREDIT_CARD");

const SANDBOX = "api-sandbox.asaas.com";
const PRODUCAO = "api.asaas.com";

/** Cobra só na API do sandbox ou na de produção do Asaas; outro endereço é configuração errada. Null se pode cobrar. */
export function recusaCobranca(env: Pick<Env, "ASAAS_API_URL">): "asaas_nao_configurado" | null {
  const host = URL.canParse(env.ASAAS_API_URL) ? new URL(env.ASAAS_API_URL).host : "";
  return host === SANDBOX || host === PRODUCAO ? null : "asaas_nao_configurado";
}

/** Link de fatura ou de estorno: só https em asaas.com ou subdomínio (o navegador nunca monta esse link). */
export const linkAsaasSeguro = (u: unknown): u is string => urlAsaas.safeParse(u).success;

export type Asaas = ReturnType<typeof criarAsaas>;

export function criarAsaas(env: Pick<Env, "ASAAS_API_URL" | "ASAAS_API_KEY">, f: typeof fetch = fetch) {
  const base = env.ASAAS_API_URL.replace(/\/$/, "");

  async function pedir<T>(operacao: string, metodo: string, caminho: string, corpo?: unknown, aceitar404 = false): Promise<T | null> {
    if (!env.ASAAS_API_KEY) throw new ErroAsaas(operacao, 0);
    let r: Response;
    try {
      r = await f(`${base}${caminho}`, {
        method: metodo,
        // o Asaas exige User-Agent; nome genérico, sem dado do projeto ou do usuário
        headers: { access_token: env.ASAAS_API_KEY, "content-type": "application/json", "user-agent": "central-do-correspondente" },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
    } catch {
      throw new ErroAsaas(operacao, 0);
    }
    if (aceitar404 && r.status === 404) return null;
    if (!r.ok) throw new ErroAsaas(operacao, r.status);
    return (await r.json()) as T;
  }
  const lista = async <T>(operacao: string, caminho: string) => (await pedir<{ data: T[] }>(operacao, "GET", caminho))!.data;
  const q = encodeURIComponent;

  return {
    async clientePorReferencia(conta: string): Promise<string | null> {
      return (await lista<{ id: string }>("buscar_cliente", `/customers?externalReference=${q(conta)}`))[0]?.id ?? null;
    },
    async criarCliente(c: { name: string; cpfCnpj: string; email: string; externalReference: string }): Promise<string> {
      // sem telefone e sem endereço (Guardião §1)
      return (await pedir<{ id: string }>("criar_cliente", "POST", "/customers", c))!.id;
    },
    /** Assinatura ativa deste cliente para esta conta (criada antes de um commit que falhou). */
    async assinaturaAtivaDaConta(customer: string, conta: string): Promise<string | null> {
      const r = await lista<{ id: string; externalReference: string | null }>("buscar_assinatura", `/subscriptions?customer=${q(customer)}&status=ACTIVE`);
      return r.find((s) => s.externalReference === conta)?.id ?? null;
    },
    /** Forma fixa (CREDIT_CARD ou PIX): com UNDEFINED, a fatura do Asaas ofereceria também o boleto (D-44). */
    async criarAssinatura(a: {
      customer: string;
      value: number;
      nextDueDate: string;
      externalReference: string;
      description: string;
      billingType: FormaAsaas;
    }): Promise<string> {
      return (await pedir<{ id: string }>("criar_assinatura", "POST", "/subscriptions", { ...a, cycle: "MONTHLY" }))!.id;
    },
    /** Troca a forma de pagamento de uma fatura em aberto (o cliente escolheu de novo antes de pagar). */
    async formaDaFatura(id: string, billingType: FormaAsaas): Promise<void> {
      await pedir("forma_da_fatura", "PUT", `/payments/${q(id)}`, { billingType });
    },
    async assinatura(id: string): Promise<AssinaturaLida> {
      const a = (await pedir<AssinaturaLida>("ler_assinatura", "GET", `/subscriptions/${q(id)}`, undefined, true)) ?? null;
      // removida há muito tempo pode sumir da API: para nós é removida
      return a ? { ...a, deleted: !!a.deleted } : { id, customer: "", externalReference: null, value: 0, nextDueDate: "", status: "INACTIVE", deleted: true };
    },
    async faturas(assinaturaId: string): Promise<(FaturaAsaas & { id: string; value: number })[]> {
      // shortcut: uma página de 100 faturas (8 anos de mensalidade); paginar se passar disso
      return lista("ler_faturas", `/subscriptions/${q(assinaturaId)}/payments?limit=100`);
    },
    async fatura(id: string): Promise<FaturaAsaas & { id: string }> {
      return (await pedir<FaturaAsaas & { id: string }>("ler_fatura", "GET", `/payments/${q(id)}`))!;
    },
    async atualizarAssinatura(id: string, campos: { value?: number; status?: "ACTIVE" | "INACTIVE"; nextDueDate?: string; billingType?: FormaAsaas }): Promise<void> {
      // sem updatePendingPayments: as faturas já geradas ficam como estão (D-30)
      await pedir("atualizar_assinatura", "PUT", `/subscriptions/${q(id)}`, campos);
    },
    async apagarAssinatura(id: string): Promise<void> {
      await pedir("apagar_assinatura", "DELETE", `/subscriptions/${q(id)}`, undefined, true);
    },
    async apagarFatura(id: string): Promise<void> {
      await pedir("apagar_fatura", "DELETE", `/payments/${q(id)}`, undefined, true);
    },
    async restaurarFatura(id: string): Promise<void> {
      await pedir("restaurar_fatura", "POST", `/payments/${q(id)}/restore`);
    },
    /**
     * Estorno integral. Cartão e Pix: na hora (Pix pode dar 400 por saldo; a rotina tenta de novo).
     * Boleto: o Asaas devolve o link em que o próprio pagador informa a conta; nunca gravamos dado bancário.
     */
    async estornar(f: { id: string; billingType?: string }): Promise<{ url: string | null }> {
      if (f.billingType === "BOLETO") {
        const r = await pedir<{ requestUrl?: string }>("estornar_boleto", "POST", `/payments/${q(f.id)}/bankSlip/refund`, {});
        return { url: linkAsaasSeguro(r?.requestUrl) ? r!.requestUrl! : null };
      }
      await pedir("estornar", "POST", `/payments/${q(f.id)}/refund`, {});
      return { url: null };
    },
  };
}
