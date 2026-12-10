import { Hono } from "hono";
import { TERMOS_VERSAO } from "../../src/regras/planos";
import type { EscritorioResumo, Eu } from "../../src/tipos-api";
import { type AppTipos, exigirUsuario } from "../contexto";
import { withUser } from "../db";

export const rotasEu = new Hono<AppTipos>();

rotasEu.get("/eu", exigirUsuario, async (c) => {
  const u = c.var.usuario!;
  const r = await withUser(c.var.pools.app, u.id, (db) =>
    db.query<EscritorioResumo>(
      `select m.conta_id as "contaId", c.nome_escritorio as "nomeEscritorio", m.perfil, c.plano,
              c.status_assinatura as "statusAssinatura", conta_ativa(c.id) as ativa,
              c.ativa_ate::text as "ativaAte", c.vencimento_em_aberto::text as "faturaVencidaEm", c.acesso_ate::text as "acessoAte",
              (c.status_assinatura = 'ativa' and c.cancelamento_pedido_em is not null) as "cancelamentoAgendado",
              exclusao_em(c.id)::text as "exclusaoEm"
         from membros m join contas c on c.id = m.conta_id
        where m.usuario_id = meu_usuario_id() and m.status = 'ativo'
        order by c.nome_escritorio`,
    ),
  );
  // "user" não tem leitura para app_user: lido como app_system, sempre pelo id da sessão
  const t = await c.var.pools.system.query<{ pendentes: boolean; admin: boolean }>(
    `select "termosVersao" is distinct from $1 as pendentes, "adminSistema" as admin from "user" where id = $2`,
    [TERMOS_VERSAO, u.id],
  );
  return c.json<Eu>({
    usuario: { id: u.id, nome: u.nome, email: u.email, adminSistema: t.rows[0]?.admin ?? false },
    escritorios: r.rows,
    termosPendentes: t.rows[0]?.pendentes ?? true,
  });
});
