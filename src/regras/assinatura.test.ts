import { type FaturaAsaas, situacaoAssinatura } from "./assinatura";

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
