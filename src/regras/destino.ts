import type { EscritorioResumo } from "../tipos-api";

/** Início do escritório; o gestor de conta que ainda não pagou vai direto para a Assinatura (DESIGN_SPEC §5.1, passo 5). */
const inicio = (e: EscritorioResumo) =>
  e.perfil === "gestor" && e.statusAssinatura === "pendente" && !e.ativa ? `/e/${e.contaId}/assinatura` : `/e/${e.contaId}`;

/** Para onde vai quem acabou de entrar: criar escritório, o único que tem, o último usado ou a escolha. */
export function destinoAposEntrar(escritorios: EscritorioResumo[], ultimoContaId: string | null): string {
  if (escritorios.length === 0) return "/criar-escritorio";
  if (escritorios.length === 1) return inicio(escritorios[0]!);
  const ultimo = escritorios.find((e) => e.contaId === ultimoContaId);
  return ultimo ? inicio(ultimo) : "/escritorios";
}
