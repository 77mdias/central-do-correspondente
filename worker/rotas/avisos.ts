import { Hono } from "hono";
import {
  type esquemaChavePush,
  esquemaInscricaoPush,
  esquemaPreferencias,
  esquemaRemoverPush,
  type esquemaTestePush,
} from "../../src/regras/esquemas";
import type { z } from "zod";
import { consumirLimite } from "../auth";
import { type AppTipos, exigirUsuario } from "../contexto";
import { registrarErro } from "../log";
import { corpo, emTransacao, ehResposta, ids, naoEncontrado, responderErro } from "./comum";

// Lembrete diário (RF-35, D-45, DESIGN_SPEC §5.5): inscrição de push do aparelho e a preferência de e-mail por membro.
export const rotasAvisos = new Hono<AppTipos>();
rotasAvisos.use("/push/*", exigirUsuario);
rotasAvisos.use("/contas/:contaId/preferencias", exigirUsuario);

/** Inscrições por pessoa: um aparelho novo empurra o mais antigo (celular trocado, navegador reinstalado). */
const MAX_INSCRICOES = 10;

rotasAvisos.get("/push/chave", (c) => c.json<z.infer<typeof esquemaChavePush>>({ chave: c.env.VAPID_PUBLIC_KEY }));

rotasAvisos.post("/push/inscrever", async (c) => {
  try {
    const i = await corpo(c, esquemaInscricaoPush);
    const u = c.var.usuario!.id;
    // como app_system e sempre pelo id da sessão: o mesmo aparelho pode trocar de dono (sair e entrar com outra conta)
    await c.var.pools.system.query(
      `insert into push_inscricoes (usuario_id, endpoint, chaves) values ($1, $2, $3)
       on conflict (endpoint) do update set usuario_id = excluded.usuario_id, chaves = excluded.chaves, criado_em = now()`,
      [u, i.endpoint, { p256dh: i.keys.p256dh, auth: i.keys.auth }],
    );
    await c.var.pools.system.query(
      `delete from push_inscricoes where usuario_id = $1 and id not in
         (select id from push_inscricoes where usuario_id = $1 order by criado_em desc limit $2)`,
      [u, MAX_INSCRICOES],
    );
    return c.body(null, 204);
  } catch (e) {
    return responderErro(c, e);
  }
});

rotasAvisos.delete("/push/inscrever", async (c) => {
  const r = await emTransacao(c, async (db) => {
    const { endpoint } = await corpo(c, esquemaRemoverPush);
    await db.query("delete from push_inscricoes where endpoint = $1", [endpoint]); // a RLS limita às próprias
  });
  return ehResposta(r) ? r : c.body(null, 204);
});

/** Notificação de teste nos aparelhos da pessoa (no máximo 1 por minuto). */
rotasAvisos.post("/push/teste", async (c) => {
  const u = c.var.usuario!.id;
  const vez = await consumirLimite(c.var.pools.system, `push-teste:${u}`, { window: 60, max: 1 });
  if (!vez.allowed) return c.json({ erro: "aguarde" }, 429);
  const push = c.var.push;
  if (!push) return c.json({ erro: "push_nao_configurado" }, 503);
  const inscricoes = await c.var.pools.system.query<{ endpoint: string; chaves: { p256dh: string; auth: string } }>(
    "select endpoint, chaves from push_inscricoes where usuario_id = $1",
    [u],
  );
  let enviados = 0;
  for (const i of inscricoes.rows) {
    const res = await push({ endpoint: i.endpoint, keys: i.chaves }, { titulo: "Teste da Central do Correspondente", corpo: "Assim chega o lembrete das 8h.", url: "/" }).catch(
      (e) => {
        registrarErro("push de teste não enviado", e);
        return "falhou" as const;
      },
    );
    if (res === "enviado") enviados++;
    if (res === "expirada") await c.var.pools.system.query("delete from push_inscricoes where endpoint = $1", [i.endpoint]);
  }
  return c.json<z.infer<typeof esquemaTestePush>>({ enviados });
});

/** Preferência do e-mail diário do próprio membro, com a conta em qualquer status (M-6). Corretor não tem lembrete. */
rotasAvisos.get("/contas/:contaId/preferencias", async (c) => {
  const r = await emTransacao(c, async (db) => {
    const [conta] = ids(c, "contaId");
    const m = await db.query<{ lembreteEmail: boolean }>(
      `select lembrete_email as "lembreteEmail" from membros
        where conta_id = $1 and usuario_id = meu_usuario_id() and status = 'ativo' and perfil in ('gestor', 'funcionaria')`,
      [conta],
    );
    if (!m.rowCount) throw naoEncontrado();
    return m.rows[0]!;
  });
  return ehResposta(r) ? r : c.json<z.infer<typeof esquemaPreferencias>>(r);
});

rotasAvisos.put("/contas/:contaId/preferencias", async (c) => {
  const r = await emTransacao(c, async (db) => {
    const [conta] = ids(c, "contaId");
    const { lembreteEmail } = await corpo(c, esquemaPreferencias);
    const p = await db.query<{ perfil: string | null }>("select meu_perfil($1)::text as perfil", [conta]);
    if (p.rows[0]?.perfil !== "gestor" && p.rows[0]?.perfil !== "funcionaria") throw naoEncontrado();
    await db.query("select definir_lembrete_email($1, $2)", [conta, lembreteEmail]);
    return { lembreteEmail };
  });
  return ehResposta(r) ? r : c.json<z.infer<typeof esquemaPreferencias>>(r);
});
