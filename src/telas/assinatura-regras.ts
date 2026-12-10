import type { Assinatura, EscritorioConta } from "@/consultas-assinatura";
import { MOTIVOS_CANCELAMENTO } from "@/regras/esquemas";
import type { Equipe } from "@/tipos-api";

export type EstadoTela = "aguardando" | "cortesia" | "ativa" | "em_atraso" | "suspensa" | "agendado" | "cancelada" | "desistencia";

/**
 * Estado da tela Assinatura (DESIGN_SPEC §5.2). Cortesia é `ativaAte` no futuro; sem o campo (ainda não vem no
 * `/api/eu`), conta pendente que grava é cortesia, que é como o `conta:liberar` deixa a conta hoje.
 */
export function estadoDaTela(a: Assinatura, e: Pick<EscritorioConta, "ativa" | "ativaAte">, hoje: string): EstadoTela {
  if (a.status === "cancelada") return a.estorno ? "desistencia" : "cancelada";
  if (a.status === "ativa") return a.canceladaEm ? "agendado" : "ativa";
  const cortesia = e.ativaAte ? e.ativaAte >= hoje : a.status === "pendente" && e.ativa;
  if (cortesia) return "cortesia";
  return a.status === "pendente" ? "aguardando" : a.status;
}

/** Quem perde o acesso ao passar para o Simples: até 5 nomes, "e mais N" e os convites pendentes (DESIGN_SPEC §5.2). */
export function perdasDoSimples(equipe: Equipe): string[] {
  const nomes = equipe.membros
    .filter((m) => m.status === "ativo" && m.perfil !== "gestor")
    .map((m) => `${m.nome} (${m.perfil === "funcionaria" ? "funcionária" : "corretor"})`);
  const linhas = nomes.slice(0, 5);
  if (nomes.length > 5) linhas.push(`e mais ${nomes.length - 5}`);
  const n = equipe.convites.length;
  if (n) linhas.push(n === 1 ? "e 1 convite pendente" : `e ${n} convites pendentes`);
  return linhas;
}

/** Motivos do cancelamento: só rádio, mapeados para a lista fechada do contrato. "Prefiro não dizer" = sem motivo. */
export const MOTIVOS: { valor: (typeof MOTIVOS_CANCELAMENTO)[number] | ""; rotulo: string }[] = [
  { valor: "preco", rotulo: "Ficou caro" },
  { valor: "nao_usou", rotulo: "Não usei o suficiente" },
  { valor: "faltou_recurso", rotulo: "Faltou alguma função" },
  { valor: "outro_sistema", rotulo: "Vou usar outro sistema" },
  { valor: "outro", rotulo: "Outro motivo" },
  { valor: "", rotulo: "Prefiro não dizer" },
];

/** Corpo do `POST …/assinatura/cancelar`: sem motivo, o campo nem vai (o esquema é estrito). */
export const corpoCancelar = (motivo: string) => (motivo ? { motivo } : {});
