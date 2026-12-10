import type { z } from "zod";
import { EVENTOS_NAVEGADOR, type EventoNavegador, MAX_CORPO_EVENTOS_BYTES, MAX_EVENTOS_LOTE } from "@/regras/telemetria";

// Envio da telemetria do navegador (ARQUITETURA, seção Telemetria). Fila em memória, lote de até 20 eventos e 8 KB,
// enviado depois de alguns segundos ou ao sair da página. Falha nunca chega ao usuário: a resposta é ignorada e
// nada é reenviado (o `409 sessao_ativa` também cai aqui: o lote é descartado).

type Evento = { nome: EventoNavegador; origem: "web" | "pwa"; props: Record<string, unknown> };

const ROTA_VISITANTE = "/api/eventos";
const CHAVE_SESSAO_ANONIMA = "cc:sessao-anonima";
const ESPERA_MS = 5_000;

let fila: { rota: string; evento: Evento }[] = [];
let relogio: ReturnType<typeof setTimeout> | undefined;
let idAnonimo: string | null = null;
const vistos = new Set<string>();

// sessionStorage pode faltar ou lançar (aba privada, cookies bloqueados): a memória do módulo segura o lugar
function lerSessao(chave: string): string | null {
  try {
    return sessionStorage.getItem(chave);
  } catch {
    return null;
  }
}
function gravarSessao(chave: string, valor: string | null) {
  try {
    if (valor === null) sessionStorage.removeItem(chave);
    else sessionStorage.setItem(chave, valor);
  } catch {
    /* sem armazenamento: vale só a memória */
  }
}

/** Id aleatório do visitante sem conta, guardado no `sessionStorage` (nunca cookie nem `localStorage`). */
export function sessaoAnonimaId(): string {
  idAnonimo ??= lerSessao(CHAVE_SESSAO_ANONIMA) ?? crypto.randomUUID();
  gravarSessao(CHAVE_SESSAO_ANONIMA, idAnonimo);
  return idAnonimo;
}

/** Depois do cadastro o id não serve mais: os eventos seguem pela rota da conta. */
export function descartarSessaoAnonima() {
  idAnonimo = null;
  gravarSessao(CHAVE_SESSAO_ANONIMA, null);
}

/** Verdadeiro só na primeira vez que a chave aparece nesta sessão da aba (ex.: faixa por status). */
export function primeiraVezNaSessao(chave: string): boolean {
  const k = `cc:telemetria:${chave}`;
  if (vistos.has(k) || lerSessao(k)) return false;
  vistos.add(k);
  gravarSessao(k, "1");
  return true;
}

function origem(): Evento["origem"] {
  return typeof window !== "undefined" && window.matchMedia?.("(display-mode: standalone)").matches ? "pwa" : "web";
}

/**
 * Põe um evento do catálogo na fila. Com `contaId` vai para a rota da conta (membro); sem ele, para a do visitante.
 * Props fora do esquema do evento não saem do navegador.
 */
export function registrar<E extends EventoNavegador>(nome: E, props: z.input<(typeof EVENTOS_NAVEGADOR)[E]>, contaId?: string) {
  if (!EVENTOS_NAVEGADOR[nome].safeParse(props).success) return;
  fila.push({ rota: contaId ? `/api/contas/${contaId}/eventos` : ROTA_VISITANTE, evento: { nome, origem: origem(), props } });
  if (fila.length >= MAX_EVENTOS_LOTE) descarregar();
  else relogio ??= setTimeout(descarregar, ESPERA_MS);
}

/** Cadastro recusado (T-03): um `cadastro_erro_validacao` por campo, só o nome dele. Devolve os erros como vieram. */
export function errosRegistrados<T extends Record<string, string>>(erros: T): T {
  for (const campo of Object.keys(erros)) registrar("cadastro_erro_validacao", { campo });
  return erros;
}

const corpo = (rota: string, eventos: Evento[]) => JSON.stringify(rota === ROTA_VISITANTE ? { sessaoAnonimaId: sessaoAnonimaId(), eventos } : { eventos });
const bytes = (s: string) => new TextEncoder().encode(s).length;

function enviar(rota: string, eventos: Evento[]) {
  // keepalive: o pedido sobrevive ao fechar a aba. A resposta não importa: nada é mostrado nem reenviado.
  fetch(rota, { method: "POST", headers: { "content-type": "application/json" }, body: corpo(rota, eventos), credentials: "same-origin", keepalive: true }).catch(() => {});
}

/** Divide em lotes de até 20 eventos cujo corpo (`corpoDe`) cabe em 8 KB. */
export function emLotes<T>(eventos: T[], corpoDe: (lote: T[]) => string): T[][] {
  const lotes: T[][] = [];
  let lote: T[] = [];
  for (const e of eventos) {
    if (lote.length === MAX_EVENTOS_LOTE || (lote.length && bytes(corpoDe([...lote, e])) > MAX_CORPO_EVENTOS_BYTES)) {
      lotes.push(lote);
      lote = [];
    }
    lote.push(e);
  }
  if (lote.length) lotes.push(lote);
  return lotes;
}

/** Envia agora tudo o que está na fila, em lotes por rota. */
export function descarregar() {
  clearTimeout(relogio);
  relogio = undefined;
  const porRota = new Map<string, Evento[]>();
  for (const { rota, evento } of fila) porRota.set(rota, [...(porRota.get(rota) ?? []), evento]);
  fila = [];
  for (const [rota, eventos] of porRota) for (const lote of emLotes(eventos, (l) => corpo(rota, l))) enviar(rota, lote);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", descarregar);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") descarregar();
  });
}
