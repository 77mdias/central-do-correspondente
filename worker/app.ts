import { Hono } from "hono";
import { criarAsaas } from "./asaas";
import { criarAuth } from "./auth";
import type { AppTipos } from "./contexto";
import { abrirPools, withUser } from "./db";
import { registrarErro } from "./log";
import { criarEnvioPush, type EnviarPush } from "./push";
import { criarEnvio, type Email, type EnviarEmail } from "./email";
import { rotasArquivos } from "./rotas/arquivos";
import { rotasAssinatura } from "./rotas/assinatura";
import { rotasCadastro } from "./rotas/cadastro";
import { rotasClientes } from "./rotas/clientes";
import { rotasConvites } from "./rotas/convites";
import { rotasCorretores } from "./rotas/corretores";
import { rotasEquipe } from "./rotas/equipe";
import { rotasAvisos } from "./rotas/avisos";
import { rotasEu } from "./rotas/eu";
import { rotasEventos } from "./rotas/eventos";
import { rotasExportacao } from "./rotas/exportacao";
import { rotasImportacao } from "./rotas/importacao";
import { rotasPortal } from "./rotas/portal";
import { rotasSistema } from "./rotas/sistema";
import { rotasTermos } from "./rotas/termos";
import { rotasVgv } from "./rotas/vgv";
import { rotasWebhookAsaas } from "./rotas/webhook-asaas";
import { registrarEvento } from "./telemetria";

/** Escritas em /api/contas/:contaId/* que valem com a conta em modo leitura (ARQUITETURA §6). */
const LIVRES_DE_LEITURA = /^\/api\/contas\/[^/]+\/(assinatura(\/.*)?|membros\/[^/]+\/desativar|preferencias|exportacao|eventos)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Versão do último arquivo de db/migrations. tests/worker/saude.test.ts falha se ficar para trás. */
export const ULTIMA_MIGRATION = "20261215130000";

/** `fetchAsaas`: dublê da API do Asaas nos testes (nunca a API de verdade). */
/** `enviarPush`: dublê do envio de Web Push nos testes (`null` = sem chave VAPID). */
export function criarApp(deps: { enviarEmail?: EnviarEmail; fetchAsaas?: typeof fetch; enviarPush?: EnviarPush | null } = {}) {
  const app = new Hono<AppTipos>();

  // O public/_headers não vale para o que o Worker responde: o nosniff de /api/* sai daqui (inclusive 404 e erro).
  app.use("/api/*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
  });

  // 503 quando o código no ar espera uma migration que o banco não tem (deploy antes do `pnpm db:migrate`).
  app.get("/api/saude", async (c) => {
    const pools = abrirPools(c.env);
    try {
      const r = await pools.system.query("select 1 from schema_migrations where version = $1", [ULTIMA_MIGRATION]);
      return r.rowCount ? c.json({ ok: true }) : c.json({ ok: false, erro: "migrations_pendentes" }, 503);
    } catch (e) {
      registrarErro("saúde: banco", e);
      return c.json({ ok: false, erro: "banco_indisponivel" }, 503);
    } finally {
      c.executionCtx.waitUntil(pools.fechar());
    }
  });

  // Por pedido: conexões, Better Auth, envio de e-mail (depois da resposta) e a sessão.
  app.use("/api/*", async (c, next) => {
    const pools = abrirPools(c.env);
    const enviarEmail = deps.enviarEmail ?? criarEnvio(c.env);
    const enviar = (e: Email) =>
      c.executionCtx.waitUntil(enviarEmail(e).catch((err) => registrarErro("e-mail não enviado", err)));
    const auth = criarAuth(c.env, pools.system, enviar);
    c.set("pools", pools);
    c.set("enviar", enviar);
    c.set("auth", auth);
    c.set("asaas", criarAsaas(c.env, deps.fetchAsaas));
    c.set("push", deps.enviarPush !== undefined ? deps.enviarPush : criarEnvioPush(c.env));
    try {
      if (c.req.path.startsWith("/api/auth/")) {
        c.set("usuario", null);
      } else {
        const s = await auth.api.getSession({ headers: c.req.raw.headers });
        c.set("usuario", s ? { id: s.user.id, email: s.user.email, nome: s.user.name } : null);
      }
      await next();
    } finally {
      c.executionCtx.waitUntil(pools.fechar());
    }
  });

  // Conta que não grava (pendente, suspensa, cancelada, cortesia vencida): 403 próprio antes da rota (A-10). Só para
  // membro da conta (quem não é segue para a rota e recebe 404, sem saber o status). A RLS segue como segunda barreira.
  app.on(["POST", "PUT", "PATCH", "DELETE"], "/api/contas/:contaId/*", async (c, next) => {
    const conta = c.req.param("contaId");
    const u = c.var.usuario;
    if (!u || !UUID.test(conta) || LIVRES_DE_LEITURA.test(c.req.path)) return next();
    const r = await withUser(c.var.pools.app, u.id, (db) =>
      db.query<{ perfil: "gestor" | "funcionaria" | "corretor" | null; ativa: boolean; status: string }>(
        `select meu_perfil($1)::text as perfil, conta_ativa($1) as ativa, (select status_assinatura from contas where id = $1) as status`,
        [conta],
      ),
    );
    const { perfil, ativa, status } = r.rows[0]!;
    if (!perfil) return next();
    const system = c.var.pools.system;
    if (!ativa) {
      const rota = `${c.req.method} ${c.req.path.replace(/[0-9a-f-]{36}/gi, ":id")}`;
      await registrarEvento(system, "gravacao_recusada_leitura", conta, { rota }, perfil);
      return c.json({ erro: "conta_somente_leitura", status }, 403);
    }
    // KPI norte: primeira gravação do dia na conta (fuso de Brasília), sem consultar a telemetria a cada escrita
    const dia = await system.query(
      "update contas set ultimo_dia_ativo = hoje_br() where id = $1 and ultimo_dia_ativo is distinct from hoje_br() returning id",
      [conta],
    );
    if (dia.rowCount) await registrarEvento(system, "conta_dia_ativo", conta, {}, perfil);
    return next();
  });

  app.on(["GET", "POST"], "/api/auth/*", (c) => c.var.auth.handler(c.req.raw));
  app.route("/api", rotasCadastro);
  app.route("/api", rotasEu);
  app.route("/api", rotasAvisos);
  app.route("/api", rotasEquipe);
  app.route("/api", rotasConvites);
  app.route("/api", rotasClientes);
  app.route("/api", rotasArquivos);
  app.route("/api", rotasCorretores);
  app.route("/api", rotasVgv);
  app.route("/api", rotasImportacao);
  app.route("/api", rotasPortal);
  app.route("/api", rotasTermos);
  app.route("/api", rotasAssinatura);
  app.route("/api", rotasWebhookAsaas);
  app.route("/api", rotasSistema);
  app.route("/api", rotasEventos);
  app.route("/api", rotasExportacao);

  app.onError((err, c) => {
    // a rota é o padrão ("/api/contas/:contaId/..."), não o endereço: o do convite leva o token
    registrarErro(`rota ${c.req.method} ${c.req.routePath}`, err);
    return c.json({ erro: "interno" }, 500);
  });

  return app;
}
