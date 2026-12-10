import { type Context, Hono } from "hono";
import type { z } from "zod";
import {
  esquemaEventosAnonimos, esquemaEventosConta, eventoAnonimo, eventoDaConta, MAX_CORPO_EVENTOS_BYTES, separarEventos,
} from "../../src/regras/telemetria";
import { consumirLimite } from "../auth";
import { type AppTipos, exigirUsuario } from "../contexto";
import { withUser } from "../db";
import { gravarEventos } from "../telemetria";
import { NAO_ENCONTRADO } from "./comum";

// Eventos de tela (TELEMETRIA_EVENTOS, ARQUITETURA §10, parecer M-9). O navegador manda só nome, origem e props do
// catálogo; conta, perfil e status da conta saem da URL conferida, da sessão e do banco. Fora da checagem de modo
// leitura (app.ts): telemetria não é escrita de domínio. Grava como app_system (o app_user não tem grant na tabela).

export const rotasEventos = new Hono<AppTipos>();

type C = Context<AppTipos>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Pedidos de telemetria por minuto, por usuário (com sessão) ou por IP (visitante), contados no banco (exato). */
const LIMITE = { window: 60, max: 30 };

/** Corpo até 8 KB (413 acima) e envelope estrito, com 1 a 20 eventos (400 com o caminho de cada campo recusado). */
async function lerLote<T extends z.ZodType>(c: C, esquema: T): Promise<z.infer<T> | Response> {
  if (Number(c.req.header("content-length") ?? 0) > MAX_CORPO_EVENTOS_BYTES) return c.json({ erro: "corpo_grande" }, 413);
  const texto = await c.req.text();
  if (new TextEncoder().encode(texto).length > MAX_CORPO_EVENTOS_BYTES) return c.json({ erro: "corpo_grande" }, 413);
  let json: unknown;
  try {
    json = JSON.parse(texto);
  } catch {
    return c.json({ erro: "validacao", campos: [] }, 400);
  }
  const r = esquema.safeParse(json);
  if (!r.success) {
    // chave a mais sai com o próprio nome (ex.: "contaId"), não com o caminho do objeto que a recebeu
    const campos = r.error.issues.flatMap((i) => (i.code === "unrecognized_keys" ? i.keys.map((k) => [...i.path, k].join(".")) : [i.path.join(".")]));
    return c.json({ erro: "validacao", campos: [...new Set(campos)] }, 400);
  }
  return r.data;
}

async function limitar(c: C, chave: string): Promise<Response | null> {
  const r = await consumirLimite(c.var.pools.system, `eventos:${chave}`, LIMITE);
  if (r.allowed) return null;
  c.header("Retry-After", String(r.retryAfter));
  return c.json({ erro: "muitas_tentativas" }, 429);
}

/** Resposta do lote: quantos foram gravados e quantos descartados (nome fora do catálogo ou da rota, props inválidas). */
const contagem = (c: C, aceitos: number, descartados: number) => c.json({ aceitos, descartados }, 200);

// Visitante sem conta (página de venda e cadastro: T-01 e T-03). Quem tem sessão já passou do cadastro.
rotasEventos.post("/eventos", async (c) => {
  if (c.var.usuario) return c.json({ erro: "sessao_ativa" }, 409);
  // o limite de 30 por minuto no banco substitui a regra da Cloudflare da §10 (decisão do Arquiteto, 2026-12-10)
  const recusa = await limitar(c, `ip:${c.req.header("cf-connecting-ip") ?? "sem-ip"}`);
  if (recusa) return recusa;
  const lote = await lerLote(c, esquemaEventosAnonimos);
  if (lote instanceof Response) return lote;
  const { validos, descartados } = separarEventos(lote.eventos, eventoAnonimo);
  const linhas = validos.map((e) => ({ ...e, props: { ...e.props, sessao_anonima_id: lote.sessaoAnonimaId } }));
  if (linhas.length) await gravarEventos(c.var.pools.system, null, "visitante", linhas);
  return contagem(c, linhas.length, descartados);
});

// Membro ativo da conta da URL (qualquer perfil); quem não é recebe 404, como nas outras rotas da conta.
rotasEventos.post("/contas/:contaId/eventos", exigirUsuario, async (c) => {
  const conta = c.req.param("contaId");
  const u = c.var.usuario!;
  if (!UUID.test(conta)) return c.json(NAO_ENCONTRADO, 404);
  const r = await withUser(c.var.pools.app, u.id, (db) =>
    db.query<{ perfil: "gestor" | "funcionaria" | "corretor" | null }>("select meu_perfil($1)::text as perfil", [conta]),
  );
  const perfil = r.rows[0]?.perfil;
  if (!perfil) return c.json(NAO_ENCONTRADO, 404);
  const recusa = await limitar(c, `u:${u.id}`);
  if (recusa) return recusa;
  const lote = await lerLote(c, esquemaEventosConta);
  if (lote instanceof Response) return lote;
  const { validos, descartados } = separarEventos(lote.eventos, eventoDaConta);
  if (validos.length) await gravarEventos(c.var.pools.system, conta, perfil, validos);
  return contagem(c, validos.length, descartados);
});
