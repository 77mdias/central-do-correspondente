import { createHmac } from "node:crypto";
import { esquemaContasSistema } from "../../src/regras/esquemas";
import { type Cenario, criarCenario, linha, poolOwner, poolSystem } from "../db/ajudantes";
import { appDeTeste, cookieDe, criarUsuarioVerificado, entrar } from "./ajudantes";
import { somarDiasBanco } from "./cenario";

// Painel do sistema (RF-68, H4) e segundo fator do administrador (M-8; ARQUITETURA fase 4 §4 e §6).

const SENHA = "senha-forte-1";
let s: Cenario;
let t: ReturnType<typeof appDeTeste>;

beforeEach(async () => {
  s = await criarCenario();
  t = appDeTeste();
});

/** Código TOTP atual (RFC 6238, SHA-1, 6 dígitos, 30 s) a partir do otpauth:// que o plugin devolve. */
function codigo(uri: string, deslocamento = 0): string {
  const b32 = new URL(uri).searchParams.get("secret")!;
  let bits = "";
  for (const ch of b32.toUpperCase()) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(ch).toString(2).padStart(5, "0");
  const chave = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const passo = Buffer.alloc(8);
  passo.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + deslocamento));
  const h = createHmac("sha1", chave).update(passo).digest();
  const o = h[h.length - 1]! & 0xf;
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

async function admin(email = `adm-${Math.random().toString(36).slice(2, 8)}@x.com`) {
  const id = await criarUsuarioVerificado(email, SENHA, "Admin");
  await poolOwner.query(`update "user" set "adminSistema" = true where id = $1`, [id]);
  return { id, email, cookie: await entrar(t.req, email, SENHA) };
}

/** Cadastro completo do segundo fator: enable + primeiro código. Devolve o cookie da sessão nova e o otpauth://. */
async function cadastrarSegundoFator(cookie: string) {
  const r = await t.req("/api/auth/two-factor/enable", { body: { password: SENHA }, cookie });
  expect(r.status).toBe(200);
  const { totpURI, backupCodes } = (await r.json()) as { totpURI: string; backupCodes: string[] };
  const v = await t.req("/api/auth/two-factor/verify-totp", { body: { code: codigo(totpURI) }, cookie });
  expect(v.status).toBe(200);
  return { cookie: cookieDe(v), uri: totpURI, backupCodes };
}

const contas = (cookie: string, qs = "") => t.req(`/api/sistema/contas${qs}`, { cookie });

describe("ordem das recusas em /api/sistema/*", () => {
  test("sem sessão: 401 nao_autenticado", async () => {
    for (const r of [await contas(""), await t.req(`/api/sistema/contas/${s.contaA}`, { method: "PATCH", body: { ativaAte: null } })]) {
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ erro: "nao_autenticado" });
    }
  });

  test("quem não é administrador: 403 sem_permissao (mesmo com segundo fator)", async () => {
    const email = "gestora@x.com";
    await criarUsuarioVerificado(email, SENHA, "Gestora");
    const { cookie } = await cadastrarSegundoFator(await entrar(t.req, email, SENHA));
    const r = await contas(cookie);
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ erro: "sem_permissao" });
  });

  test("administrador sem segundo fator: 403 segundo_fator_pendente, também no PATCH", async () => {
    const a = await admin();
    for (const r of [await contas(a.cookie), await t.req(`/api/sistema/contas/${s.contaA}`, { method: "PATCH", body: { ativaAte: null }, cookie: a.cookie })]) {
      expect(r.status).toBe(403);
      expect(await r.json()).toEqual({ erro: "segundo_fator_pendente" });
    }
    // cadastro começado (enable) sem o primeiro código ainda não conta
    await t.req("/api/auth/two-factor/enable", { body: { password: SENHA }, cookie: a.cookie });
    expect((await contas(a.cookie)).status).toBe(403);
  });

  test("administrador com segundo fator abre o painel", async () => {
    const a = await admin();
    const { cookie } = await cadastrarSegundoFator(a.cookie);
    expect((await contas(cookie)).status).toBe(200);
  });
});

describe("segundo fator", () => {
  test("confirmar o cadastro derruba as outras sessões do usuário", async () => {
    const a = await admin();
    const antes = await entrar(t.req, a.email, SENHA); // outro aparelho, aberto antes do cadastro
    const { cookie } = await cadastrarSegundoFator(a.cookie);
    expect((await contas(antes)).status).toBe(401);
    expect((await contas(a.cookie)).status).toBe(401);
    expect((await contas(cookie)).status).toBe(200);
    expect((await poolSystem.query(`select 1 from "session" where "userId" = $1`, [a.id])).rowCount).toBe(1);
  });

  test("login pede o código e nunca confia no aparelho, mesmo com trustDevice: true", async () => {
    const a = await admin();
    const { uri, backupCodes } = await cadastrarSegundoFator(a.cookie);
    const desafio = async () => {
      const r = await t.req("/api/auth/sign-in/email", { body: { email: a.email, password: SENHA } });
      expect(await r.json()).toMatchObject({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
      return cookieDe(r);
    };
    const totp = await t.req("/api/auth/two-factor/verify-totp", { body: { code: codigo(uri), trustDevice: true }, cookie: await desafio() });
    const backup = await t.req("/api/auth/two-factor/verify-backup-code", { body: { code: backupCodes[0], trustDevice: true }, cookie: await desafio() });
    for (const r of [totp, backup]) {
      expect(r.status).toBe(200);
      expect(r.headers.getSetCookie().some((c) => c.includes("trust_device="))).toBe(false);
    }
    // com a sessão do código, o painel abre; um login novo, com o cookie da sessão anterior, pede o código de novo
    expect((await contas(cookieDe(totp))).status).toBe(200);
    const r = await t.req("/api/auth/sign-in/email", { body: { email: a.email, password: SENHA }, cookie: cookieDe(backup) });
    expect(await r.json()).toMatchObject({ twoFactorRedirect: true });
  });

  test("código: 5 tentativas a cada 5 minutos, depois 429", async () => {
    const a = await admin();
    await cadastrarSegundoFator(a.cookie);
    const aparelho = appDeTeste(); // outro IP: o cadastro já gastou uma tentativa do limite neste
    const r = await aparelho.req("/api/auth/sign-in/email", { body: { email: a.email, password: SENHA } });
    const desafio = cookieDe(r);
    const status: number[] = [];
    for (let i = 0; i < 6; i++)
      status.push((await aparelho.req("/api/auth/two-factor/verify-totp", { body: { code: "000000" }, cookie: desafio })).status);
    expect(status.slice(0, 5).every((x) => x === 401)).toBe(true);
    expect(status[5]).toBe(429);
      });

  test("trava da conta (S-1): 5 códigos errados de IPs diferentes travam por 15 min, mesmo com o código certo, e vão ao log", async () => {
    const a = await admin();
    const { uri } = await cadastrarSegundoFator(a.cookie);
    const avisos: unknown[] = [];
    const original = console.warn;
    console.warn = (x: unknown) => void avisos.push(x);
    const tentar = async (code: string) => {
      const aparelho = appDeTeste(); // um IP por tentativa: o limite por IP (5 a cada 5 min) nunca chega
      const desafio = cookieDe(await aparelho.req("/api/auth/sign-in/email", { body: { email: a.email, password: SENHA } }));
      return aparelho.req("/api/auth/two-factor/verify-totp", { body: { code }, cookie: desafio });
    };
    try {
      for (let i = 0; i < 5; i++) expect((await tentar("000000")).status).toBe(401);
      const r = await tentar(codigo(uri));
      expect(r.status).toBe(429);
      expect(await r.json()).toMatchObject({ code: "ACCOUNT_TEMPORARILY_LOCKED" });
    } finally {
      console.warn = original;
    }
    const travado = await linha<{ min: number }>(`select round(extract(epoch from "lockedUntil" - now()) / 60)::int as min from "twoFactor" where "userId" = $1`, [a.id]);
    expect(travado.min).toBe(15);
    expect(avisos).toEqual([
      { onde: "auth", evento: "segundo_fator_travado", motivo: "conta_travada", usuario: a.id },
      { onde: "auth", evento: "segundo_fator_travado", motivo: "tentativa_com_conta_travada", usuario: a.id },
    ]);
  });

  test("segredo e códigos de recuperação guardados cifrados; tirar o adminSistema apaga o segundo fator", async () => {
    const a = await admin();
    const { uri, backupCodes } = await cadastrarSegundoFator(a.cookie);
    const linhaTf = await linha<{ secret: string; backupCodes: string }>(`select secret, "backupCodes" from "twoFactor" where "userId" = $1`, [a.id]);
    expect(linhaTf.secret).not.toContain(new URL(uri).searchParams.get("secret")!);
    expect(linhaTf.backupCodes).not.toContain(backupCodes[0]!);
    await poolOwner.query(`update "user" set "adminSistema" = false where id = $1`, [a.id]);
    expect((await poolSystem.query(`select 1 from "twoFactor" where "userId" = $1`, [a.id])).rowCount).toBe(0);
    expect(await linha(`select "twoFactorEnabled" as tf from "user" where id = $1`, [a.id])).toEqual({ tf: false });
    // e o login volta a ser só com senha (sem pedir um código que não existe mais)
    const r = await t.req("/api/auth/sign-in/email", { body: { email: a.email, password: SENHA } });
    expect(await r.json()).not.toHaveProperty("twoFactorRedirect");
  });
});

describe("painel", () => {
  let cookie: string;
  let adminId: string;
  beforeEach(async () => {
    const a = await admin();
    adminId = a.id;
    cookie = (await cadastrarSegundoFator(a.cookie)).cookie;
    await poolOwner.query(`update contas set nome_escritorio = 'Silva Alfa', ativa_ate = hoje_br() where id = $1`, [s.contaA]);
    await poolOwner.query(`update contas set nome_escritorio = 'Silva Beta 50%', status_assinatura = 'pendente', ativa_ate = hoje_br() - 1 where id = $1`, [s.contaB]);
    await poolOwner.query(`update contas set nome_escritorio = 'Outro', status_assinatura = 'pendente', ativa_ate = hoje_br() + 30 where id = $1`, [s.contaSimples]);
  });

  const listar = async (qs = "") => {
    const r = await contas(cookie, qs);
    expect(r.status).toBe(200);
    return esquemaContasSistema.parse(await r.json());
  };

  test("lista com gestor, documento mascarado e sem dado de cliente; contagens de todas as contas", async () => {
    const corpo = await listar();
    expect(corpo.contas.map((c) => c.nomeEscritorio)).toEqual(["Outro", "Silva Alfa", "Silva Beta 50%"]);
    const a = corpo.contas.find((c) => c.id === s.contaA)!;
    expect(a).toMatchObject({ emailGestor: "ga@a.com", documentoMascarado: "***.***.*89-09", plano: "com_corretores", status: "ativa" });
    expect(Object.keys(a).sort()).toEqual(["ativaAte", "criadaEm", "documentoMascarado", "emailGestor", "id", "nomeEscritorio", "plano", "status"]);
    expect(JSON.stringify(corpo)).not.toContain("12345678909");
    expect(JSON.stringify(corpo)).not.toContain("Cliente");
    expect(corpo.contagem).toEqual({ pendente: 2, ativa: 1, em_atraso: 0, suspensa: 0, cancelada: 0 });
    expect(corpo.contagemCortesia).toBe(2); // A (último dia hoje) e Outro; B venceu ontem
  });

  test("filtros: busca (texto puro), status e cortesia combinam; contagens não mudam", async () => {
    const tudo = await listar();
    const ids = async (qs: string) => {
      const c = await listar(qs);
      expect([c.contagem, c.contagemCortesia]).toEqual([tudo.contagem, tudo.contagemCortesia]);
      return c.contas.map((k) => k.id);
    };
    expect(await ids("?busca=silva")).toEqual([s.contaA, s.contaB]);
    expect(await ids("?busca=50%25")).toEqual([s.contaB]);
    expect(await ids("?busca=%25")).toEqual([s.contaB]);
    expect(await ids("?status=pendente")).toEqual([s.contaSimples, s.contaB]);
    expect(await ids("?cortesia=true")).toEqual([s.contaSimples, s.contaA]);
    expect(await ids("?cortesia=false")).toHaveLength(3);
    expect(await ids("?busca=silva&cortesia=true")).toEqual([s.contaA]);
    expect(await ids("?busca=silva&status=pendente&cortesia=true")).toEqual([]);
    expect((await contas(cookie, "?status=xyz")).status).toBe(400);
    expect((await contas(cookie, "?cortesia=talvez")).status).toBe(400);
  });

  test("PATCH: cortesia e plano pela definir_cortesia, com auditoria em nome do administrador", async () => {
    const ate = await somarDiasBanco(60);
    const patch = (corpo: unknown, conta = s.contaB) => t.req(`/api/sistema/contas/${conta}`, { method: "PATCH", body: corpo, cookie });
    expect((await patch({ plano: "simples", ativaAte: ate })).status).toBe(204);
    expect(await linha(`select plano, ativa_ate::text as ate from contas where id = $1`, [s.contaB])).toEqual({ plano: "simples", ate });
    expect((await patch({ plano: "com_corretores" })).status).toBe(204); // ativaAte ausente mantém
    expect(await linha(`select plano, ativa_ate::text as ate from contas where id = $1`, [s.contaB])).toEqual({ plano: "com_corretores", ate });
    expect((await patch({ ativaAte: null })).status).toBe(204); // encerra
    expect(await linha(`select ativa_ate from contas where id = $1`, [s.contaB])).toEqual({ ativa_ate: null });
    const aud = await poolSystem.query(`select usuario_id from auditoria where conta_id = $1 and entidade = 'cortesia'`, [s.contaB]);
    expect(aud.rows).toEqual([{ usuario_id: adminId }, { usuario_id: adminId }, { usuario_id: adminId }]);
  });

  test("PATCH recusa data no passado, corpo vazio e conta inexistente", async () => {
    const patch = (corpo: unknown, conta = s.contaA) => t.req(`/api/sistema/contas/${conta}`, { method: "PATCH", body: corpo, cookie });
    const r = await patch({ ativaAte: await somarDiasBanco(-2) });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ erro: "validacao", campos: ["ativaAte"] });
    expect((await patch({})).status).toBe(400);
    expect((await patch({ ativaAte: null, extra: 1 })).status).toBe(400);
    expect((await patch({ ativaAte: null }, "00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await patch({ ativaAte: null }, "nao-e-uuid")).status).toBe(404);
  });
});
