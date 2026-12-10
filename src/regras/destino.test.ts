import type { EscritorioResumo } from "../tipos-api";
import { destinoAposEntrar } from "./destino";

const e = (contaId: string): EscritorioResumo => ({
  contaId, nomeEscritorio: contaId, perfil: "gestor", plano: "simples", statusAssinatura: "ativa", ativa: true,
  ativaAte: null, faturaVencidaEm: null, acessoAte: null, cancelamentoAgendado: false, exclusaoEm: null,
});

test("sem escritório vai criar", () => expect(destinoAposEntrar([], null)).toBe("/criar-escritorio"));
test("um escritório entra direto", () => expect(destinoAposEntrar([e("a")], "z")).toBe("/e/a"));
test("vários: último usado, se ainda existir", () => {
  expect(destinoAposEntrar([e("a"), e("b")], "b")).toBe("/e/b");
  expect(destinoAposEntrar([e("a"), e("b")], "z")).toBe("/escritorios");
  expect(destinoAposEntrar([e("a"), e("b")], null)).toBe("/escritorios");
});

test("gestor de conta que ainda não pagou vai para a Assinatura", () => {
  const pendente = { ...e("a"), statusAssinatura: "pendente" as const, ativa: false };
  expect(destinoAposEntrar([pendente], null)).toBe("/e/a/assinatura");
  expect(destinoAposEntrar([pendente, e("b")], "a")).toBe("/e/a/assinatura");
  // cortesia (pendente que grava) e funcionária seguem para o início
  expect(destinoAposEntrar([{ ...pendente, ativa: true }], null)).toBe("/e/a");
  expect(destinoAposEntrar([{ ...pendente, perfil: "funcionaria" }], null)).toBe("/e/a");
});
