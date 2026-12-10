import { Hono } from "hono";
import type { z } from "zod";
import { mascararDocumento } from "../../src/regras/documento";
import { esquemaBuscaContasSistema, esquemaCortesia, type esquemaContasSistema, STATUS_ASSINATURA } from "../../src/regras/esquemas";
import { emSistema } from "../assinatura";
import type { AppTipos } from "../contexto";
import { registrarCortesia } from "../telemetria";
import { corpo, ErroRota, ids, naoEncontrado, responderErro, SEM_PERMISSAO } from "./comum";

// Painel do sistema (RF-68, H4; ARQUITETURA fase 4 §4): todas as contas, então lê e grava como app_system, só depois
// de conferir o administrador com o segundo fator. Nenhum dado de cliente das correspondentes; CPF/CNPJ mascarado.

export const rotasSistema = new Hono<AppTipos>();

/** Nesta ordem: sem sessão 401; não é administrador 403; administrador sem segundo fator 403 próprio (vai ao cadastro). */
rotasSistema.use("/sistema/*", async (c, next) => {
  const u = c.var.usuario;
  if (!u) return c.json({ erro: "nao_autenticado" }, 401);
  // lido do banco na hora: tirar o adminSistema ou o segundo fator vale já no pedido seguinte
  const r = await c.var.pools.system.query<{ admin: boolean; segundoFator: boolean }>(
    `select "adminSistema" as admin, "twoFactorEnabled" as "segundoFator" from "user" where id = $1`,
    [u.id],
  );
  const eu = r.rows[0];
  if (!eu?.admin) return c.json(SEM_PERMISSAO, 403);
  if (!eu.segundoFator) return c.json({ erro: "segundo_fator_pendente" }, 403);
  await next();
});

type Contas = z.infer<typeof esquemaContasSistema>;

rotasSistema.get("/sistema/contas", async (c) => {
  const q = esquemaBuscaContasSistema.safeParse(c.req.query());
  if (!q.success) return c.json({ erro: "validacao", campos: q.error.issues.map((i) => String(i.path[0])) }, 400);
  const { busca, status, cortesia } = q.data;
  const db = c.var.pools.system;
  const [lista, porStatus, emCortesia] = await Promise.all([
    db.query<Omit<Contas["contas"][number], "documentoMascarado"> & { doc: string }>(
      `select c.id, c.nome_escritorio as "nomeEscritorio", g.email as "emailGestor", c.documento_titular as doc, c.plano,
              c.status_assinatura as status, c.ativa_ate::text as "ativaAte", c.criado_em as "criadaEm"
         from contas c
         left join lateral (select u.email from membros m join "user" u on u.id = m.usuario_id
                             where m.conta_id = c.id and m.perfil = 'gestor' and m.status = 'ativo'
                             order by m.criado_em limit 1) g on true
        where ($1::text is null or c.nome_escritorio ilike '%' || $1 || '%')
          and ($2::status_assinatura is null or c.status_assinatura = $2)
          and (not $3 or c.ativa_ate >= hoje_br())
        order by c.nome_escritorio, c.id`,
      // a busca é texto puro: % e _ digitados não viram curinga
      [busca ? busca.replace(/[\\%_]/g, "\\$&") : null, status ?? null, cortesia === true],
    ),
    db.query<{ status: Contas["contas"][number]["status"]; n: number }>(
      "select status_assinatura as status, count(*)::int as n from contas group by 1",
    ),
    db.query<{ n: number }>("select count(*)::int as n from contas where ativa_ate >= hoje_br()"),
  ]);
  const contagem = Object.fromEntries(STATUS_ASSINATURA.options.map((s) => [s, 0])) as Contas["contagem"];
  for (const { status: s, n } of porStatus.rows) contagem[s] = n;
  const resposta: Contas = {
    contas: lista.rows.map(({ doc, criadaEm, ...k }) => ({
      ...k,
      documentoMascarado: mascararDocumento(doc),
      criadaEm: new Date(criadaEm).toISOString(),
    })),
    contagem,
    contagemCortesia: emCortesia.rows[0]!.n,
  };
  return c.json(resposta);
});

/** Plano e "ativa até" pela função do banco (confere o administrador, recusa data no passado e grava auditoria). */
rotasSistema.patch("/sistema/contas/:id", async (c) => {
  try {
    const [conta] = ids(c, "id");
    const { plano, ativaAte } = await corpo(c, esquemaCortesia);
    await emSistema(c.var.pools.system, async (db) => {
      const atual = await db.query<{ ate: string | null }>("select ativa_ate::text as ate from contas where id = $1 for update", [conta]);
      if (!atual.rowCount) throw naoEncontrado();
      // ativaAte ausente mantém a data atual (definir_cortesia aceita repetir a data, mesmo vencida)
      const ate = ativaAte === undefined ? atual.rows[0]!.ate : ativaAte;
      await db.query("select definir_cortesia($1, $2, $3, $4)", [conta, plano ?? null, ate, c.var.usuario!.id]);
      if (ativaAte !== undefined) await registrarCortesia(db, conta!, ate);
    });
    return c.body(null, 204);
  } catch (e) {
    const passado = (e as { message?: string }).message === "data_no_passado";
    return responderErro(c, passado ? new ErroRota(400, { erro: "validacao", campos: ["ativaAte"] }) : e);
  }
});
