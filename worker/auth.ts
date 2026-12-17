import { betterAuth } from "better-auth";
import { createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { twoFactor } from "better-auth/plugins";
import { logAuth, registrarErro } from "./log";
import type { Pool } from "pg";
import type { Email } from "./email";
import { emailContaExistente, emailRecuperarSenha, emailVerificacao } from "./emails";
import type { Env } from "./env";

/**
 * Better Auth por pedido (no Worker, conexões não podem ser reaproveitadas entre pedidos).
 * Só login: escritórios, membros e convites são tabelas nossas. Configuração de e-mail e senha igual à do AtelieSys.
 */
export function criarAuth(env: Pick<Env, "APP_URL" | "BETTER_AUTH_SECRET">, system: Pool, enviar: (e: Email) => void) {
  const app = env.APP_URL.replace(/\/$/, "");
  // confirmação do cadastro do segundo fator em andamento (verify-totp com sessão e sem segundo fator), por pedido
  const cadastros = new WeakMap<object, string>();
  // e-mail confirmado agora neste pedido (id do usuário), para entrarAposConfirmar
  const confirmados = new WeakMap<Request, string>();
  return betterAuth({
    baseURL: app,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [app],
    database: system,
    // os avisos e erros do Better Auth passam pela limpeza dos logs (nada de e-mail nem dados da linha)
    logger: { level: "warn", log: logAuth },
    advanced: {
      database: { generateId: "uuid" },
      // no Worker, o IP do cliente vem da Cloudflare neste cabeçalho; sem IP, o limite viraria um balde só para todos
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    user: {
      additionalFields: {
        termosVersao: { type: "string", required: false, input: false },
        termosAceitosEm: { type: "date", required: false, input: false },
        adminSistema: { type: "boolean", required: false, defaultValue: false, input: false },
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 8,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => enviar({ para: user.email, ...emailRecuperarSenha(url, user.name) }),
      // com requireEmailVerification o Better Auth responde igual para e-mail novo e existente; aqui a pessoa é avisada
      onExistingUserSignUp: async ({ user }) => enviar({ para: user.email, ...emailContaExistente(`${app}/entrar`, user.name) }),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      // o login automático do Better Auth vale para qualquer navegador; o nosso só no do cadastro (entrarAposConfirmar)
      autoSignInAfterVerification: false,
      afterEmailVerification: async (user, request) => {
        if (request) confirmados.set(request, user.id);
      },
      sendVerificationEmail: async ({ user, url }) => {
        // quem entra pelo convite tem o e-mail confirmado pelo próprio link do convite
        if (await temConviteAberto(system, user.email, user.createdAt)) return;
        const link = new URL(url);
        link.searchParams.set("callbackURL", "/entrar?confirmado=1");
        enviar({ para: user.email, ...emailVerificacao(link.toString(), user.name) });
      },
    },
    // segundo fator (M-8, só administrador do sistema): TOTP; segredo e códigos de recuperação cifrados no banco.
    // Trava por conta declarada aqui (achado S-1 do #38): 5 códigos errados seguidos, de qualquer IP e em qualquer
    // desafio, travam o login com segundo fator por 15 minutos (429 ACCOUNT_TEMPORARILY_LOCKED)
    plugins: [
      twoFactor({
        issuer: "Central do Correspondente",
        backupCodeOptions: { storeBackupCodes: "encrypted" },
        accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 900 },
      }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (!ctx.path.startsWith("/two-factor/verify-")) return;
        if (ctx.path === "/two-factor/verify-totp") {
          const s = await getSessionFromCtx(ctx);
          if (s && !s.user.twoFactorEnabled) cadastros.set(ctx.context, s.user.id);
        }
        // sem "confiar neste aparelho" para administrador, seja qual for o corpo (o plugin aceita trustDevice: true)
        return { context: { body: { ...ctx.body, trustDevice: false } } };
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") return marcarCadastro(ctx);
        if (ctx.path === "/verify-email") return entrarAposConfirmar(ctx, ctx.request && confirmados.get(ctx.request));
        if (ctx.path.startsWith("/two-factor/verify-")) await logarTrava(ctx, system);
        // cadastro confirmado: a sessão nova fica e as outras caem (inclusive as abertas antes do segundo fator)
        const id = cadastros.get(ctx.context);
        const nova = ctx.context.newSession;
        if (!id || nova?.user.id !== id) return;
        await system.query(`delete from "session" where "userId" = $1 and token <> $2`, [id, nova.session.token]);
      }),
    },
    // registro de acesso de 6 meses (Marco Civil, art. 15): IP e horário de cada sessão criada. Uma falha aqui não
    // derruba o login; fica no log para correção
    databaseHooks: {
      session: {
        create: {
          after: async (s, ctx) => {
            // o IP inteiro do cabeçalho: o s.ipAddress do Better Auth corta o IPv6 em /64 (bom para o limite, não para o registro)
            const ip = ctx?.request?.headers.get("cf-connecting-ip") ?? ctx?.headers?.get("cf-connecting-ip") ?? s.ipAddress;
            await system
              .query("insert into registros_acesso (usuario_id, ip) values ($1, $2)", [s.userId, ip?.slice(0, 64) || null])
              .catch((e) => registrarErro("registro de acesso não gravado", e));
          },
        },
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      // um comando só (upsert): duas requisições juntas não colidem na chave única (o armazenamento "database" do
      // Better Auth lê e depois insere, e a segunda dava duplicate key em rateLimit_key_key)
      customStorage: { consume: (chave, regra) => consumirLimite(system, chave, regra) },
      window: 60,
      max: 100,
      customRules: {
        "/sign-up/email": { window: 3600, max: 5 },
        "/sign-in/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 3600, max: 3 },
        "/send-verification-email": { window: 3600, max: 3 },
        // código do segundo fator: 5 tentativas a cada 5 minutos, depois 429
        "/two-factor/verify-totp": { window: 300, max: 5 },
        "/two-factor/verify-backup-code": { window: 300, max: 5 },
      },
    },
  });
}

export type Auth = ReturnType<typeof criarAuth>;

type CtxAuth = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

// D-46: confirmar o e-mail no mesmo navegador do cadastro já entra no app. Em outro navegador, não: quem cadastrou o
// e-mail de outra pessoa (e sabe a senha) não pode deixá-la usando uma conta que ele também acessa
// 1 h: a validade do link de confirmação
const cookieCadastro = (ctx: CtxAuth) => ctx.context.createAuthCookie("cadastro", { maxAge: 3600 });

/** Marca o navegador do cadastro com o id do usuário, assinado. E-mail já existente recebe o id fictício do Better Auth. */
async function marcarCadastro(ctx: CtxAuth): Promise<void> {
  const id = (ctx.context.returned as { user?: { id?: unknown } } | undefined)?.user?.id;
  if (typeof id !== "string") return;
  const c = cookieCadastro(ctx);
  await ctx.setSignedCookie(c.name, id, ctx.context.secret, c.attributes);
}

/** E-mail confirmado neste pedido, no navegador marcado no cadastro do mesmo usuário: abre a sessão. */
async function entrarAposConfirmar(ctx: CtxAuth, confirmado: string | undefined): Promise<void> {
  if (!confirmado) return;
  const c = cookieCadastro(ctx);
  if ((await ctx.getSignedCookie(c.name, ctx.context.secret)) !== confirmado) return;
  const usuario = await ctx.context.internalAdapter.findUserById(confirmado);
  // conta com segundo fator nunca entra sem o código (hoje só existe em conta antiga, que não chega aqui)
  if (!usuario || (usuario as { twoFactorEnabled?: boolean | null }).twoFactorEnabled) return;
  const sessao = await ctx.context.internalAdapter.createSession(usuario.id);
  await setSessionCookie(ctx, { session: sessao, user: usuario });
  ctx.setCookie(c.name, "", { ...c.attributes, maxAge: 0 });
}

/**
 * Log da trava do segundo fator (para o alerta): no código errado que trava a conta e em cada tentativa recusada
 * enquanto ela estiver travada. Só o id do usuário e o motivo; nunca e-mail, código nem IP.
 */
async function logarTrava(ctx: CtxAuth, system: Pool): Promise<void> {
  const erro = (ctx.context.returned as { body?: { code?: unknown } } | undefined)?.body?.code;
  if (typeof erro !== "string") return;
  // a trava só vale no login (desafio no cookie two_factor, cujo valor guardado é o id do usuário)
  const desafio = await ctx.getSignedCookie(ctx.context.createAuthCookie("two_factor").name, ctx.context.secret);
  const usuario = desafio ? (await ctx.context.internalAdapter.findVerificationValue(desafio))?.value : undefined;
  if (!usuario) return;
  const r = await system.query(`select 1 from "twoFactor" where "userId" = $1 and "lockedUntil" > now()`, [usuario]);
  if (!r.rowCount) return;
  const motivo = erro === "ACCOUNT_TEMPORARILY_LOCKED" ? "tentativa_com_conta_travada" : "conta_travada";
  console.warn({ onde: "auth", evento: "segundo_fator_travado", motivo, usuario: UUID.test(usuario) ? usuario : "?" });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Janela deslizante igual à do Better Auth: dentro da janela soma 1 e libera até `max`; acima disso recusa sem
 * mexer em `lastRequest` (a contagem passa de `max` só para marcar a recusa); fora da janela recomeça em 1.
 */
export async function consumirLimite(system: Pool, chave: string, { window, max }: { window: number; max: number }) {
  const agora = Date.now();
  const r = await system.query<{ count: number; ultimo: number }>(
    `insert into "rateLimit" (key, count, "lastRequest") values ($1, 1, $2)
     on conflict (key) do update set
       count = case when "rateLimit"."lastRequest" <= $2::bigint - $3 then 1 else "rateLimit".count + 1 end,
       "lastRequest" = case when "rateLimit"."lastRequest" <= $2::bigint - $3 or "rateLimit".count < $4 then $2 else "rateLimit"."lastRequest" end
     returning count, "lastRequest" as ultimo`,
    [chave, agora, window * 1000, max],
  );
  const { count, ultimo } = r.rows[0]!;
  if (count <= max) return { allowed: true, retryAfter: null };
  return { allowed: false, retryAfter: Math.max(1, Math.ceil((ultimo + window * 1000 - agora) / 1000)) };
}

/** Conta criada há menos de 15 min com convite aberto para o e-mail: entra pelo convite, sem e-mail de confirmação. */
async function temConviteAberto(system: Pool, email: string, criadoEm: Date): Promise<boolean> {
  if (Date.now() - new Date(criadoEm).getTime() > 15 * 60_000) return false;
  const r = await system.query(
    `select 1 from convites where email = lower($1) and aceito_em is null and revogado_em is null and expira_em > now() limit 1`,
    [email],
  );
  return (r.rowCount ?? 0) > 0;
}
