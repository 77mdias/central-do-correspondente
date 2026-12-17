import { aceitouConversao, estornoDasFaturas, type FaturaAsaas, fimPeriodoPago, formaPagamento, podeDesistir, primeiroPagamentoEm, situacaoAssinatura, somarMes, statusFatura } from "./assinatura";

const ATIVA = { status: "ACTIVE", deleted: false } as const;
const HOJE = "2026-12-20";
const paga: FaturaAsaas = { status: "RECEIVED", dueDate: "2026-11-10" };
const situacao = (faturas: FaturaAsaas[], extra: Partial<Parameters<typeof situacaoAssinatura>[0]> = {}) =>
  situacaoAssinatura({ assinatura: ATIVA, faturas, acessoAte: null, hoje: HOJE, ...extra });

test("assinatura removida → cancelada", () => {
  expect(situacao([paga], { assinatura: { status: "ACTIVE", deleted: true } })).toEqual({ status: "cancelada", vencimentoEmAberto: null });
});

test("cancelamento agendado: ativa até acesso_ate (inclusive), cancelada depois", () => {
  const inativa = { status: "INACTIVE", deleted: false } as const;
  expect(situacao([paga], { assinatura: inativa, acessoAte: HOJE }).status).toBe("ativa");
  expect(situacao([paga], { assinatura: inativa, acessoAte: "2026-12-19" }).status).toBe("cancelada");
  expect(situacao([paga], { assinatura: inativa, acessoAte: null }).status).toBe("cancelada");
});

test("nenhuma fatura paga → pendente, mesmo com a primeira vencida", () => {
  expect(situacao([])).toEqual({ status: "pendente", vencimentoEmAberto: null });
  expect(situacao([{ status: "OVERDUE", dueDate: "2026-12-01" }])).toEqual({ status: "pendente", vencimentoEmAberto: null });
});

test("CONFIRMED, RECEIVED e RECEIVED_IN_CASH contam como pagas", () => {
  for (const status of ["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"]) {
    expect(situacao([{ status, dueDate: "2026-12-10" }]).status, status).toBe("ativa");
  }
});

test("estorno ou chargeback da única paga → volta a pendente", () => {
  for (const status of ["REFUNDED", "REFUND_IN_PROGRESS", "CHARGEBACK_REQUESTED"]) {
    expect(situacao([{ status, dueDate: "2026-12-10" }]).status, status).toBe("pendente");
  }
});

test("em dia → ativa; fatura pendente que vence hoje ainda não atrasou", () => {
  expect(situacao([paga, { status: "PENDING", dueDate: HOJE }])).toEqual({ status: "ativa", vencimentoEmAberto: null });
});

test("atraso: até o 7º dia em_atraso, no 8º suspensa (RN-16)", () => {
  expect(situacao([paga, { status: "OVERDUE", dueDate: "2026-12-13" }])).toEqual({ status: "em_atraso", vencimentoEmAberto: "2026-12-13" });
  expect(situacao([paga, { status: "OVERDUE", dueDate: "2026-12-12" }])).toEqual({ status: "suspensa", vencimentoEmAberto: "2026-12-12" });
});

test("PENDING com vencimento antes de hoje conta como vencida", () => {
  expect(situacao([paga, { status: "PENDING", dueDate: "2026-12-19" }])).toEqual({ status: "em_atraso", vencimentoEmAberto: "2026-12-19" });
});

test("a vencida mais antiga define o vencimento em aberto", () => {
  const r = situacao([paga, { status: "OVERDUE", dueDate: "2026-12-15" }, { status: "OVERDUE", dueDate: "2026-11-15" }]);
  expect(r).toEqual({ status: "suspensa", vencimentoEmAberto: "2026-11-15" });
});

test("atraso atravessa o mês", () => {
  expect(situacao([paga, { status: "OVERDUE", dueDate: "2026-11-30" }], { hoje: "2026-12-07" }).status).toBe("em_atraso");
  expect(situacao([paga, { status: "OVERDUE", dueDate: "2026-11-30" }], { hoje: "2026-12-08" }).status).toBe("suspensa");
});

describe("conversão em cancelada (§3.7)", () => {
  const V2 = "2026-12-v2";
  // suspensa desde vencimento + 8: vencimento 2026-09-14 → início 2026-09-22; 90 dias depois = 2026-12-21
  const suspensa = [paga, { status: "OVERDUE", dueDate: "2026-09-14" }];

  test("suspensa: no 89º dia não converte, no 90º converte", () => {
    expect(situacao(suspensa, { termosVersaoGestor: V2 })).toEqual({ status: "suspensa", vencimentoEmAberto: "2026-09-14" });
    expect(situacao(suspensa, { termosVersaoGestor: V2, hoje: "2026-12-21" })).toEqual({ status: "cancelada", vencimentoEmAberto: null, convertida: true });
  });

  test("gestor ainda nos termos v1 não converte", () => {
    for (const v of ["v1", null, "rascunho-1"]) expect(situacao(suspensa, { termosVersaoGestor: v, hoje: "2027-03-01" }).status, String(v)).toBe("suspensa");
  });

  test("cortesia vencida sem assinatura: conta de ativa_ate + 1", () => {
    // cortesia até 2026-09-21 → início 2026-09-22
    const base = { assinatura: null, faturas: [], acessoAte: null, ativaAte: "2026-09-21", termosVersaoGestor: V2 };
    expect(situacaoAssinatura({ ...base, hoje: "2026-12-20" }).convertida).toBeUndefined();
    expect(situacaoAssinatura({ ...base, hoje: "2026-12-21" })).toEqual({ status: "cancelada", vencimentoEmAberto: null, convertida: true });
  });

  test("cortesia em vigor ou que acabou depois do início do modo leitura adia a conversão", () => {
    expect(situacao(suspensa, { termosVersaoGestor: V2, hoje: "2027-01-10", ativaAte: "2027-01-10" }).status).toBe("suspensa");
    expect(situacao(suspensa, { termosVersaoGestor: V2, hoje: "2027-01-10", ativaAte: "2026-10-31" }).status).toBe("suspensa"); // 70 dias
    expect(situacao(suspensa, { termosVersaoGestor: V2, hoje: "2027-01-30", ativaAte: "2026-10-31" }).convertida).toBe(true); // 90 dias
  });

  test("os 90 dias contam no máximo desde o aceite dos termos v2", () => {
    // em modo leitura desde 2026-09-22, mas o gestor só aceitou a v2 em 2026-12-16: converte em 2027-03-16
    const aceite = { termosVersaoGestor: V2, termosAceitosEmGestor: "2026-12-16" };
    expect(situacao(suspensa, { ...aceite, hoje: "2026-12-21" }).status).toBe("suspensa");
    expect(situacao(suspensa, { ...aceite, hoje: "2027-03-15" }).status).toBe("suspensa");
    expect(situacao(suspensa, { ...aceite, hoje: "2027-03-16" }).convertida).toBe(true);
    const cortesia = { assinatura: null, faturas: [], acessoAte: null, ativaAte: "2026-06-30", ...aceite };
    expect(situacaoAssinatura({ ...cortesia, hoje: "2026-12-17" }).convertida).toBeUndefined();
  });

  test("ativa, em atraso e pendente com assinatura não convertem", () => {
    expect(situacao([paga], { termosVersaoGestor: V2, hoje: "2027-12-01" }).status).toBe("ativa");
    expect(situacao([], { termosVersaoGestor: V2, hoje: "2027-12-01" }).status).toBe("pendente");
  });

  test("versões novas também valem", () => {
    expect(aceitouConversao("2026-12-v3")).toBe(true);
    expect(aceitouConversao("2027-03-v1")).toBe(true);
    expect(aceitouConversao("2026-11-v9")).toBe(false);
  });
});

test("fim do período pago: último vencimento pago + 1 mês − 1 dia", () => {
  expect(fimPeriodoPago([{ status: "PENDING", dueDate: "2026-12-10" }])).toBeNull();
  expect(fimPeriodoPago([paga, { status: "CONFIRMED", dueDate: "2026-12-10" }, { status: "PENDING", dueDate: "2027-01-10" }])).toBe("2027-01-09");
  expect(somarMes("2027-01-31")).toBe("2027-02-28");
  expect(somarMes("2026-12-15")).toBe("2027-01-15");
});

test("desistência: até 7 dias da confirmação do primeiro pagamento, estornado inclusive", () => {
  const faturas: FaturaAsaas[] = [{ status: "REFUNDED", dueDate: "2026-12-01", confirmedDate: "2026-12-02" }, { status: "RECEIVED", dueDate: "2026-12-15", paymentDate: "2026-12-15" }];
  expect(primeiroPagamentoEm(faturas)).toBe("2026-12-02");
  expect(podeDesistir("2026-12-13", HOJE)).toBe(true);
  expect(podeDesistir("2026-12-12", HOJE)).toBe(false);
  expect(podeDesistir(null, HOJE)).toBe(false);
});

test("status da fatura e do estorno para a tela", () => {
  expect(statusFatura({ status: "PENDING", dueDate: HOJE }, HOJE)).toBe("em_aberto");
  expect(statusFatura({ status: "PENDING", dueDate: "2026-12-01" }, HOJE)).toBe("vencida");
  expect(statusFatura(paga, HOJE)).toBe("paga");
  expect(statusFatura({ status: "REFUND_IN_PROGRESS", dueDate: HOJE }, HOJE)).toBe("estornada");
  expect(estornoDasFaturas([paga])).toBeNull();
  expect(estornoDasFaturas([{ status: "REFUND_REQUESTED", dueDate: HOJE }])).toBe("em_processamento");
  expect(estornoDasFaturas([{ status: "REFUNDED", dueDate: HOJE }])).toBe("estornado");
  expect(formaPagamento("PIX")).toBe("pix");
  expect(formaPagamento("UNDEFINED")).toBeNull();
});
