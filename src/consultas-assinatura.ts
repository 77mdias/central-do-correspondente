import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { api } from "./api";
import { esquemaAssinatura, type esquemaEscritorioResumo } from "./regras/esquemas";
import type { EscritorioResumo } from "./tipos-api";

export type Assinatura = z.infer<typeof esquemaAssinatura>;

/**
 * Escritório como vem de `/api/eu`. Os campos da fase 4 chegam no `EscritorioResumo` com o PR 2 (#36); até ele
 * entrar na main, ficam opcionais aqui e as telas toleram a ausência. Depois, isto é o próprio `EscritorioResumo`.
 */
export type EscritorioConta = EscritorioResumo &
  Partial<Pick<z.infer<typeof esquemaEscritorioResumo>, "ativaAte" | "faturaVencidaEm" | "acessoAte" | "cancelamentoAgendado" | "exclusaoEm">>;

export const chaveAssinatura = (contaId: string) => ["assinatura", contaId] as const;

/**
 * Chamada às rotas da assinatura, com a resposta conferida pelo esquema do contrato: assim o link do Asaas
 * só entra na tela se for https num domínio do Asaas (E-05).
 */
export async function chamarAssinatura<T>(esquema: z.ZodType<T>, caminho: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  return esquema.parse(await api<unknown>(caminho, init));
}

export const useAssinatura = (contaId: string, ativo = true) =>
  useQuery({
    queryKey: chaveAssinatura(contaId),
    queryFn: () => chamarAssinatura(esquemaAssinatura, `/api/contas/${contaId}/assinatura`),
    enabled: ativo,
  });
