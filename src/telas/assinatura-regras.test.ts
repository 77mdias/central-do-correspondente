import type { Assinatura } from "@/consultas-assinatura";
import { esquemaCancelar, MOTIVOS_CANCELAMENTO } from "@/regras/esquemas";
import { corpoCancelar, estadoDaTela, MOTIVOS, perdasDoSimples } from "./assinatura-regras";

const base: Assinatura = {
  plano: "com_corretores",
  status: "ativa",
  valorCentavos: 14900,
  documentoMascarado: "***.***.789-09",
  proximoVencimento: "2027-01-05",
  ultimaFatura: null,
  canceladaEm: null,
  acessoAte: null,
  primeiroPagamentoEm: "2026-12-05",
  podeDesistir: false,
  estorno: null,
};
const hoje = "2026-12-10";
const grava = { ativa: true, ativaAte: null };
const naoGrava = { ativa: false, ativaAte: null };

test("estado da tela pelo status da assinatura", () => {
  expect(estadoDaTela({ ...base, status: "pendente" }, naoGrava, hoje)).toBe("aguardando");
  expect(estadoDaTela(base, grava, hoje)).toBe("ativa");
  expect(estadoDaTela({ ...base, status: "em_atraso" }, grava, hoje)).toBe("em_atraso");
  expect(estadoDaTela({ ...base, status: "suspensa" }, naoGrava, hoje)).toBe("suspensa");
  expect(estadoDaTela({ ...base, canceladaEm: "2026-12-09T12:00:00Z", acessoAte: "2027-01-04" }, grava, hoje)).toBe("agendado");
  expect(estadoDaTela({ ...base, status: "cancelada" }, naoGrava, hoje)).toBe("cancelada");
  expect(estadoDaTela({ ...base, status: "cancelada", estorno: { status: "em_processamento" } }, naoGrava, hoje)).toBe("desistencia");
});

test("cortesia: ativaAte no futuro; sem a data, pendente que grava", () => {
  expect(estadoDaTela({ ...base, status: "pendente" }, { ativa: true, ativaAte: "2027-03-31" }, hoje)).toBe("cortesia");
  expect(estadoDaTela({ ...base, status: "pendente" }, { ativa: true, ativaAte: null }, hoje)).toBe("cortesia");
  // cortesia vencida volta ao status da assinatura
  expect(estadoDaTela({ ...base, status: "pendente" }, { ativa: false, ativaAte: "2026-12-01" }, hoje)).toBe("aguardando");
  // quem paga e tem data de cortesia continua "ativa"
  expect(estadoDaTela(base, { ativa: true, ativaAte: "2027-03-31" }, hoje)).toBe("ativa");
});

test("quem perde o acesso no Simples: 5 nomes, o resto e os convites", () => {
  const membro = (i: number, perfil: "gestor" | "funcionaria" | "corretor", status: "ativo" | "desativado" = "ativo") => ({
    id: String(i), nome: `Pessoa ${i}`, email: `p${i}@x.com`, perfil, status,
  });
  const equipe = {
    membros: [membro(0, "gestor"), membro(1, "funcionaria"), ...[2, 3, 4, 5, 6, 7].map((i) => membro(i, "corretor")), membro(8, "corretor", "desativado")],
    convites: [{ id: "c", email: "c@x.com", perfil: "corretor" as const, expiraEm: "2026-12-15" }],
  };
  expect(perdasDoSimples(equipe)).toEqual([
    "Pessoa 1 (funcionária)",
    "Pessoa 2 (corretor)",
    "Pessoa 3 (corretor)",
    "Pessoa 4 (corretor)",
    "Pessoa 5 (corretor)",
    "e mais 2",
    "e 1 convite pendente",
  ]);
  expect(perdasDoSimples({ membros: [membro(0, "gestor")], convites: [] })).toEqual([]);
});

test("motivos do cancelamento: só a lista do contrato, e 'Prefiro não dizer' vai sem motivo", () => {
  expect(MOTIVOS.map((m) => m.valor).filter(Boolean)).toEqual([...MOTIVOS_CANCELAMENTO]);
  for (const m of MOTIVOS) expect(esquemaCancelar.safeParse(corpoCancelar(m.valor)).success).toBe(true);
  expect(corpoCancelar("")).toEqual({});
  expect(corpoCancelar("preco")).toEqual({ motivo: "preco" });
});
