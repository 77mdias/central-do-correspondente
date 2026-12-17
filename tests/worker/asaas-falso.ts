// Dublê em memória da API v3 do Asaas, no formato do `fetch`. Os testes nunca chamam o Asaas de verdade.

export type Fatura = {
  id: string;
  subscription: string;
  status: string;
  dueDate: string;
  value: number;
  billingType: string;
  invoiceUrl: string;
  confirmedDate: string | null;
  deleted: boolean;
};
export type Assinatura = {
  id: string;
  customer: string;
  externalReference: string | null;
  value: number;
  nextDueDate: string;
  status: "ACTIVE" | "INACTIVE" | "EXPIRED";
  deleted: boolean;
  billingType: string;
  cycle: string;
};

export function asaasFalso() {
  let seq = 0;
  const rodada = Math.random().toString(36).slice(2, 8); // ids únicos entre testes (índice único em contas)
  const novoId = (p: string) => `${p}_${rodada}${++seq}`;
  const clientes = new Map<string, { id: string; externalReference: string; cpfCnpj: string; email: string; name: string }>();
  const assinaturas = new Map<string, Assinatura>();
  const faturas = new Map<string, Fatura>();
  const chamadas: { metodo: string; caminho: string; corpo: unknown }[] = [];
  /** Respostas forçadas: "METODO /caminho-regex" → status. */
  const falhas: { padrao: RegExp; status: number }[] = [];

  const gerarFatura = (a: Assinatura, dueDate: string): Fatura => {
    const id = novoId("pay");
    const f: Fatura = { id, subscription: a.id, status: "PENDING", dueDate, value: a.value, billingType: a.billingType ?? "UNDEFINED", invoiceUrl: `https://sandbox.asaas.com/i/${id}`, confirmedDate: null, deleted: false };
    faturas.set(id, f);
    return f;
  };

  const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

  const fetchFalso = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(entrada));
    const metodo = init?.method ?? "GET";
    const caminho = url.pathname.replace(/^\/v3/, "");
    const corpo = init?.body ? JSON.parse(String(init.body)) : undefined;
    chamadas.push({ metodo, caminho: caminho + url.search, corpo });
    if ((init?.headers as Record<string, string>)?.access_token !== "chave-sandbox-de-teste") return json(401, {});
    const forcada = falhas.find((f) => f.padrao.test(`${metodo} ${caminho}`));
    if (forcada) return json(forcada.status, { errors: [{ code: "x" }] });
    const p = url.searchParams;
    let m: RegExpExecArray | null;

    if (metodo === "GET" && caminho === "/customers") return json(200, { data: [...clientes.values()].filter((c) => c.externalReference === p.get("externalReference")) });
    if (metodo === "POST" && caminho === "/customers") {
      const c = { id: novoId("cus"), ...corpo };
      clientes.set(c.id, c);
      return json(200, c);
    }
    if (metodo === "GET" && caminho === "/subscriptions") {
      return json(200, { data: [...assinaturas.values()].filter((a) => a.customer === p.get("customer") && !a.deleted && (!p.get("status") || a.status === p.get("status"))) });
    }
    if (metodo === "POST" && caminho === "/subscriptions") {
      const a: Assinatura = { id: novoId("sub"), status: "ACTIVE", deleted: false, ...corpo };
      assinaturas.set(a.id, a);
      gerarFatura(a, a.nextDueDate);
      return json(200, a);
    }
    if ((m = /^\/subscriptions\/([^/]+)$/.exec(caminho))) {
      const a = assinaturas.get(m[1]!);
      if (!a) return json(404, {});
      if (metodo === "GET") return json(200, a);
      if (metodo === "PUT") {
        Object.assign(a, corpo);
        return json(200, a);
      }
      if (metodo === "DELETE") {
        a.deleted = true;
        for (const f of faturas.values()) if (f.subscription === a.id && ["PENDING", "OVERDUE"].includes(f.status)) f.deleted = true;
        return json(200, { deleted: true, id: a.id });
      }
    }
    if (metodo === "GET" && (m = /^\/subscriptions\/([^/]+)\/payments$/.exec(caminho))) {
      return json(200, { data: [...faturas.values()].filter((f) => f.subscription === m![1] && !f.deleted) });
    }
    if ((m = /^\/payments\/([^/]+)(\/.*)?$/.exec(caminho))) {
      const f = faturas.get(m[1]!);
      if (!f) return json(404, {});
      const acao = m[2] ?? "";
      if (metodo === "GET" && !acao) return json(200, f);
      if (metodo === "PUT" && !acao) {
        Object.assign(f, corpo);
        return json(200, f);
      }
      if (metodo === "DELETE" && !acao) {
        f.deleted = true;
        return json(200, { deleted: true });
      }
      if (metodo === "POST" && acao === "/restore") {
        f.deleted = false;
        return json(200, f);
      }
      if (metodo === "POST" && acao === "/refund") {
        f.status = "REFUNDED";
        return json(200, f);
      }
      if (metodo === "POST" && acao === "/bankSlip/refund") {
        f.status = "REFUND_REQUESTED";
        return json(200, { requestUrl: `https://www.asaas.com/refund/${f.id}` });
      }
    }
    return json(404, {});
  }) as typeof fetch;

  return {
    fetch: fetchFalso,
    clientes,
    assinaturas,
    faturas,
    chamadas,
    falhas,
    /** Assinatura da conta. */
    assinaturaDe: (conta: string) => [...assinaturas.values()].find((a) => a.externalReference === conta)!,
    faturasDe: (sub: string) => [...faturas.values()].filter((f) => f.subscription === sub && !f.deleted),
    /** Marca a fatura como paga (por padrão por Pix, confirmada no dia dado). */
    pagar(f: Fatura, confirmedDate: string, billingType = "PIX") {
      Object.assign(f, { status: "RECEIVED", confirmedDate, billingType });
    },
    gerarFatura,
  };
}

export type AsaasFalso = ReturnType<typeof asaasFalso>;
