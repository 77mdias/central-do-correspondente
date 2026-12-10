import type { EscritorioConta } from "@/consultas-assinatura";
import { faixaDaConta, MODO_LEITURA } from "./FaixaConta";

const hoje = "2026-12-10";
const conta = (o: Partial<EscritorioConta>): EscritorioConta => ({
  contaId: "c",
  nomeEscritorio: "Silva",
  perfil: "gestor",
  plano: "com_corretores",
  statusAssinatura: "ativa",
  ativa: true,
  ativaAte: null,
  faturaVencidaEm: null,
  acessoAte: null,
  cancelamentoAgendado: false,
  exclusaoEm: null,
  ...o,
});
const perfis = ["gestor", "funcionaria", "corretor"] as const;
const faixas = (o: Partial<EscritorioConta>) => perfis.map((perfil) => faixaDaConta(conta({ ...o, perfil }), hoje));

test("ativa: nenhuma faixa", () => expect(faixas({})).toEqual([null, null, null]));

test("aguardando pagamento: gestor paga; os outros falam com ele", () => {
  const [g, f, c] = faixas({ statusAssinatura: "pendente", ativa: false });
  expect(g).toMatchObject({ tom: "atencao", acao: { rotulo: "Pagar assinatura", destino: "assinatura" } });
  expect(g?.texto).toMatch(/^Falta pagar a assinatura/);
  expect(f).toEqual({ tom: "atencao", texto: MODO_LEITURA });
  expect(c).toEqual({ tom: "atencao", texto: MODO_LEITURA });
});

test("em atraso: datas da fatura; corretor não vê", () => {
  const [g, f, c] = faixas({ statusAssinatura: "em_atraso", faturaVencidaEm: "2026-12-05" });
  expect(g).toMatchObject({ tom: "atencao", acao: { rotulo: "Ver fatura", destino: "fatura" } });
  expect(g?.texto).toBe("A fatura de 05/12 venceu. Pague até 12/12 para o escritório não ficar em modo leitura.");
  expect(f?.texto).toBe("A assinatura do escritório está em atraso. Avise o gestor para não perder a edição em 12/12.");
  expect(c).toBeNull();
  // sem o campo novo do /api/eu, o texto sai sem data
  expect(faixaDaConta(conta({ statusAssinatura: "em_atraso" }), hoje)?.texto).not.toMatch(/undefined|\d\d\/\d\d/);
});

test("suspensa e cancelada: erro; link da fatura só para o gestor", () => {
  const [g, f, c] = faixas({ statusAssinatura: "suspensa", ativa: false, faturaVencidaEm: "2026-12-01" });
  expect(g).toMatchObject({ tom: "erro", acao: { rotulo: "Pagar fatura", destino: "fatura" } });
  expect(g?.texto).toContain("a fatura de 01/12 está vencida. Nada foi apagado.");
  expect([f, c]).toEqual([
    { tom: "erro", texto: MODO_LEITURA },
    { tom: "erro", texto: MODO_LEITURA },
  ]);
  const [gc, fc] = faixas({ statusAssinatura: "cancelada", ativa: false });
  expect(gc).toMatchObject({ tom: "erro", acao: { rotulo: "Assinar de novo" } });
  expect(fc?.acao).toBeUndefined();
});

test("cortesia: só o gestor, só nos últimos 7 dias", () => {
  expect(faixas({ statusAssinatura: "pendente", ativaAte: "2027-03-31" })).toEqual([null, null, null]);
  const [g, f] = faixas({ statusAssinatura: "pendente", ativaAte: "2026-12-15" });
  expect(g).toMatchObject({ tom: "info", texto: "Sua cortesia termina em 15/12/2026. Ative a assinatura para continuar editando depois dessa data." });
  expect(f).toBeNull();
});

test("cancelamento agendado: faixa info do gestor nos últimos 7 dias", () => {
  expect(faixas({ cancelamentoAgendado: true, acessoAte: "2027-01-04" })).toEqual([null, null, null]);
  const [g, f] = faixas({ cancelamentoAgendado: true, acessoAte: "2026-12-14" });
  expect(g).toMatchObject({ tom: "info", acao: { rotulo: "Voltar a assinar" } });
  expect(f).toBeNull();
});
