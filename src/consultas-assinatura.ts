/// <reference types="vite/client" />
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { api, ErroApi } from "./api";
import { esquemaAssinatura, type esquemaEscritorioResumo } from "./regras/esquemas";
import type { EscritorioResumo } from "./tipos-api";

export type Assinatura = z.infer<typeof esquemaAssinatura>;

/**
 * Escritório como vem de `/api/eu`, com os campos da fase 4 opcionais: o tipo `Eu` muda no PR 2 do Backend
 * e, até lá, a API ainda não os manda. As telas toleram a ausência.
 */
export type EscritorioConta = EscritorioResumo &
  Partial<Pick<z.infer<typeof esquemaEscritorioResumo>, "ativaAte" | "faturaVencidaEm" | "acessoAte" | "cancelamentoAgendado" | "exclusaoEm">>;

export const chaveAssinatura = (contaId: string) => ["assinatura", contaId] as const;

/**
 * Chamada às rotas da assinatura, com a resposta conferida pelo esquema do contrato: assim o link do Asaas
 * só entra na tela se for https num domínio do Asaas (E-05).
 */
export async function chamarAssinatura<T>(esquema: z.ZodType<T>, caminho: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  try {
    return esquema.parse(await api<unknown>(caminho, init));
  } catch (e) {
    // shortcut: as rotas da assinatura são do PR 2 do Backend; até elas existirem, em desenvolvimento o 404 cai
    // nos dados falsos de src/dev/assinatura-falsa.ts (fora do build de produção). Sai quando o PR 2 entrar.
    if (import.meta.env.DEV && e instanceof ErroApi && e.status === 404) {
      const { responder } = await import("./dev/assinatura-falsa");
      return esquema.parse(responder(caminho, init));
    }
    throw e;
  }
}

export const useAssinatura = (contaId: string, ativo = true) =>
  useQuery({
    queryKey: chaveAssinatura(contaId),
    queryFn: () => chamarAssinatura(esquemaAssinatura, `/api/contas/${contaId}/assinatura`),
    enabled: ativo,
  });
