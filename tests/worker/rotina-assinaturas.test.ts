import { somarDias } from "../../src/regras/datas";
import { criarAsaas } from "../../worker/asaas";
import type { Email } from "../../worker/email";
import { LIMITE_EVENTOS_ANONIMOS, LIMITE_EVENTOS_TOTAL, rotinaAssinaturas } from "../../worker/rotinas/assinaturas";
import type { S3 } from "../../worker/s3";
import { type Cenario, criarCenario, linha, poolOwner, poolSystem } from "../db/ajudantes";
import { TEST_ENV } from "../test-env";
import { type AsaasFalso, type Assinatura, asaasFalso } from "./asaas-falso";
import { hojeBanco } from "./cenario";

// Rotina diária das assinaturas (§3.4 e §3.7): reconciliação, conversão em cancelada, aviso de 7 dias, exclusão e retenção.

let s: Cenario;
let falso: AsaasFalso;
let hoje: string;
let emails: Email[];
let apagados: string[];
let s3Falha: boolean;
const s3 = {
  apagar: async (caminho: string) => {
    if (s3Falha) throw new Error("storage fora");
    apagados.push(caminho);
  },
} as unknown as S3;

beforeEach(async () => {
  s = await criarCenario();
  await poolOwner.query("truncate eventos_asaas, contas_encerradas");
  falso = asaasFalso();
  hoje = await hojeBanco();
  emails = [];
  apagados = [];
  s3Falha = false;
});

const rodar = () =>
  rotinaAssinaturas({ pool: poolSystem, asaas: criarAsaas(TEST_ENV, falso.fetch), s3, enviar: async (e) => void emails.push(e), appUrl: TEST_ENV.APP_URL });

/** Assinatura da conta no dublê, com uma fatura paga, e os ids gravados na conta. */
async function comAssinatura(conta: string) {
  const sub: Assinatura = { id: `sub_${conta.slice(0, 8)}`, customer: `cus_${conta.slice(0, 8)}`, externalReference: conta, value: 149, nextDueDate: hoje, status: "ACTIVE", deleted: false, billingType: "UNDEFINED", cycle: "MONTHLY" };
  falso.assinaturas.set(sub.id, sub);
  falso.pagar(falso.gerarFatura(sub, somarDias(hoje, -40)), somarDias(hoje, -40));
  await poolOwner.query("update contas set asaas_customer_id = $2, asaas_subscription_id = $3 where id = $1", [conta, sub.customer, sub.id]);
  return sub;
}
const vencida = (sub: Assinatura, diasAtras: number) => {
  const f = falso.gerarFatura(sub, somarDias(hoje, -diasAtras));
  f.status = "OVERDUE";
  return f;
};
const conta = (id: string) =>
  linha<{ s: string; v: string | null; acesso: string | null; aviso: string | null; exclusao: string | null }>(
    `select status_assinatura as s, vencimento_em_aberto::text as v, acesso_ate::text as acesso, exclusao_aviso_em::text as aviso,
            exclusao_em(id)::text as exclusao from contas where id = $1`,
    [id],
  );
// aceite antigo: os 90 dias da conversão não ficam presos à data do aceite (ver o teste "aceite recente")
const termosV2 = (usuario: string, aceitoHaDias = 365) =>
  poolOwner.query(`update "user" set "termosVersao" = '2026-12-v2', "termosAceitosEm" = now() - make_interval(days => $2) where id = $1`, [usuario, aceitoHaDias]);

describe("reconciliação", () => {
  test("RN-16: no 7º dia em_atraso, no 8º suspensa, sem depender do webhook", async () => {
    const sub = await comAssinatura(s.contaB);
    const f = vencida(sub, 7);
    await rodar();
    expect(await conta(s.contaB)).toMatchObject({ s: "em_atraso", v: f.dueDate });
    f.dueDate = somarDias(hoje, -8);
    const r = await rodar();
    expect(await conta(s.contaB)).toMatchObject({ s: "suspensa", v: f.dueDate });
    expect(r).toMatchObject({ reconciliadas: 1, mudancas: 1, falhas: 0 });
  });

  test("fim do cancelamento agendado: cancelada no dia seguinte a acesso_ate", async () => {
    const sub = await comAssinatura(s.contaB);
    sub.status = "INACTIVE";
    await poolOwner.query("update contas set acesso_ate = hoje_br() - 1, cancelamento_pedido_em = now() - interval '20 days' where id = $1", [s.contaB]);
    await rodar();
    expect((await conta(s.contaB)).s).toBe("cancelada");
  });

  test("Asaas fora numa conta não para as outras", async () => {
    await comAssinatura(s.contaB);
    const outra = await comAssinatura(s.contaSimples);
    vencida(outra, 10);
    falso.falhas.push({ padrao: new RegExp(`/subscriptions/sub_${s.contaB.slice(0, 8)}`), status: 503 });
    const r = await rodar();
    expect(r.falhas).toBe(1);
    expect((await conta(s.contaSimples)).s).toBe("suspensa");
  });
});

describe("conversão em cancelada (90 dias, termos v2)", () => {
  test("suspensa: no 89º dia não converte; no 90º converte, cancela no Asaas e avisa o gestor", async () => {
    await termosV2(s.gB);
    const sub = await comAssinatura(s.contaB);
    const f = vencida(sub, 97); // início do modo leitura = vencimento + 8 = 89 dias atrás
    await rodar();
    expect((await conta(s.contaB)).s).toBe("suspensa");
    f.dueDate = somarDias(hoje, -98);
    const r = await rodar();
    expect(r.convertidas).toBe(1);
    expect(await conta(s.contaB)).toEqual({ s: "cancelada", v: null, acesso: hoje, aviso: null, exclusao: somarDias(hoje, 90) });
    expect(sub.deleted).toBe(true);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ para: "gb@b.com" });
    expect(emails[0]!.assunto).toMatch(/cancelada/);
    expect(emails[0]!.texto).toContain(`/e/${s.contaB}/assinatura`);
  });

  test("aceite recente: suspensa há 200 dias só converte 90 dias depois do aceite da v2", async () => {
    await termosV2(s.gB, 10);
    const sub = await comAssinatura(s.contaB);
    vencida(sub, 200);
    await rodar();
    expect((await conta(s.contaB)).s).toBe("suspensa");
    expect(sub.deleted).toBe(false);
  });

  test("gestor ainda nos termos v1 não converte", async () => {
    await poolOwner.query(`update "user" set "termosVersao" = 'v1' where id = $1`, [s.gB]);
    const sub = await comAssinatura(s.contaB);
    vencida(sub, 200);
    await rodar();
    expect((await conta(s.contaB)).s).toBe("suspensa");
    expect(sub.deleted).toBe(false);
  });

  test("cortesia vencida sem assinatura: 89º dia não, 90º sim (sem chamar o Asaas)", async () => {
    await termosV2(s.gS);
    await poolOwner.query("update contas set status_assinatura = 'pendente', ativa_ate = hoje_br() - 90 where id = $1", [s.contaSimples]);
    await rodar();
    expect((await conta(s.contaSimples)).s).toBe("pendente");
    await poolOwner.query("update contas set ativa_ate = hoje_br() - 91 where id = $1", [s.contaSimples]);
    await rodar();
    expect(await conta(s.contaSimples)).toMatchObject({ s: "cancelada", acesso: hoje, aviso: null });
    expect(falso.chamadas).toHaveLength(0);
  });
});

describe("aviso de 7 dias e exclusão", () => {
  test("avisa o gestor 7 dias antes, uma vez só, e grava exclusao_aviso_em", async () => {
    await poolOwner.query("update contas set status_assinatura = 'cancelada', acesso_ate = hoje_br() - 82 where id = $1", [s.contaB]);
    await rodar();
    expect(emails).toHaveLength(0); // faltam 8 dias
    await poolOwner.query("update contas set acesso_ate = hoje_br() - 83 where id = $1", [s.contaB]);
    expect((await rodar()).avisos).toBe(1);
    expect((await rodar()).avisos).toBe(0);
    expect(emails).toHaveLength(1);
    expect(emails[0]!.assunto).toMatch(/serão apagados/);
    expect((await conta(s.contaB)).aviso).toBe(hoje);
  });

  test("exclui no 91º dia: Storage, Asaas e banco, nessa ordem", async () => {
    const sub = await comAssinatura(s.contaA);
    await poolOwner.query(
      "update contas set status_assinatura = 'cancelada', acesso_ate = hoje_br() - 91, exclusao_aviso_em = hoje_br() - 7 where id = $1",
      [s.contaA],
    );
    const r = await rodar();
    expect(r.excluidas).toBe(1);
    expect(apagados).toEqual([`${s.contaA}/${s.cliente1A}/x.pdf`]);
    expect(sub.deleted).toBe(true);
    expect((await poolOwner.query("select 1 from contas where id = $1", [s.contaA])).rowCount).toBe(0);
    expect((await poolOwner.query("select 1 from contas_encerradas where conta_id = $1", [s.contaA])).rowCount).toBe(1);
  });

  test("Storage fora: a conta fica e tenta no dia seguinte", async () => {
    await poolOwner.query(
      "update contas set status_assinatura = 'cancelada', acesso_ate = hoje_br() - 91, exclusao_aviso_em = hoje_br() - 7 where id = $1",
      [s.contaA],
    );
    s3Falha = true;
    expect(await rodar()).toMatchObject({ excluidas: 0, falhas: 1 });
    expect((await poolOwner.query("select 1 from contas where id = $1", [s.contaA])).rowCount).toBe(1);
    s3Falha = false;
    expect((await rodar()).excluidas).toBe(1);
  });

  test("assinou de novo entre a seleção e a trava: reconfere aviso e data e não toca no Storage", async () => {
    await poolOwner.query(
      "update contas set status_assinatura = 'cancelada', acesso_ate = hoje_br() - 91, exclusao_aviso_em = hoje_br() - 7 where id = $1",
      [s.contaA],
    );
    // a seleção das contas a excluir já passou quando o "Assinar de novo" grava (status segue cancelada até pagar)
    const query = async (sql: string, params?: unknown[]) => {
      const r = await poolSystem.query(sql, params);
      if (sql.includes("exclusao_em(id) < hoje_br() order by id"))
        await poolOwner.query("select aplicar_assinatura_asaas($1, 'cus_novo', 'sub_novo')", [s.contaA]);
      return r;
    };
    const pool = new Proxy(poolSystem, { get: (p, k) => (k === "query" ? query : Reflect.get(p, k, p)) });
    const r = await rotinaAssinaturas({ pool, asaas: criarAsaas(TEST_ENV, falso.fetch), s3, enviar: async () => {}, appUrl: TEST_ENV.APP_URL });
    expect(r.excluidas).toBe(0);
    expect(apagados).toEqual([]);
    expect((await poolOwner.query("select 1 from arquivos where conta_id = $1 and apagado_em is null", [s.contaA])).rowCount).toBeGreaterThan(0);
  });

  test("sem aviso há 7 dias, não exclui", async () => {
    await poolOwner.query(
      "update contas set status_assinatura = 'cancelada', acesso_ate = hoje_br() - 100, exclusao_aviso_em = hoje_br() - 3 where id = $1",
      [s.contaB],
    );
    expect((await rodar()).excluidas).toBe(0);
  });
});

test("estorno da desistência que ficou para depois: a rotina tenta de novo", async () => {
  const sub = await comAssinatura(s.contaB);
  const paga = falso.faturasDe(sub.id)[0]!;
  await poolOwner.query(
    `insert into auditoria (conta_id, acao, entidade, entidade_id, detalhe) values ($1, 'alterar', 'assinatura', $1, $2)`,
    [s.contaB, JSON.stringify({ operacao: "desistir", faturas: [paga.id] })],
  );
  await poolOwner.query("update contas set status_assinatura = 'cancelada' where id = $1", [s.contaB]);
  expect((await rodar()).estornos).toBe(1);
  expect(paga.status).toBe("REFUNDED");
  expect((await rodar()).estornos).toBe(0);
});

test("retenção: eventos do Asaas e contas encerradas com mais de 5 anos saem", async () => {
  await poolOwner.query(
    `insert into eventos_asaas (id, tipo, recebido_em, processado_em) values ('evt_velho', 'X', now() - interval '5 years 1 day', now()), ('evt_novo', 'X', now() - interval '4 years', now())`,
  );
  await poolOwner.query(
    `insert into contas_encerradas (conta_id, nome_escritorio, documento_titular, excluida_em) values
       (gen_random_uuid(), 'Velha', '12345678909', hoje_br() - interval '5 years 1 day'), (gen_random_uuid(), 'Nova', '12345678909', hoje_br() - 30)`,
  );
  expect((await rodar()).apagadosAntigos).toBe(2);
  expect((await poolOwner.query("select id from eventos_asaas")).rows).toEqual([{ id: "evt_novo" }]);
  expect((await poolOwner.query("select nome_escritorio from contas_encerradas")).rows).toEqual([{ nome_escritorio: "Nova" }]);
});

test("retenção: eventos de produto com mais de 13 meses saem (M-9)", async () => {
  await poolOwner.query(
    `insert into eventos_produto (nome, conta_id, criado_em) values
       ('evento_velho', $1, now() - interval '13 months 1 day'), ('evento_novo', $1, now() - interval '12 months')`,
    [s.contaA],
  );
  expect((await rodar()).apagadosAntigos).toBe(1);
  expect((await poolOwner.query("select nome from eventos_produto where nome like 'evento_%'")).rows).toEqual([{ nome: "evento_novo" }]);
});

test("retenção: registros de acesso com mais de 6 meses saem (Marco Civil, art. 15)", async () => {
  await poolOwner.query(
    `insert into registros_acesso (usuario_id, ip, criado_em) values
       (gen_random_uuid(), '203.0.113.1', now() - interval '6 months 1 day'), (gen_random_uuid(), '203.0.113.2', now() - interval '5 months')`,
  );
  expect((await rodar()).apagadosAntigos).toBe(1);
  expect((await poolOwner.query("select ip from registros_acesso where ip like '203.0.113.%'")).rows).toEqual([{ ip: "203.0.113.2" }]);
});

describe("alerta de volume da telemetria (T-1)", () => {
  /** n eventos ao meio-dia de ontem (Brasília); anônimos sem conta. */
  const eventosOntem = (n: number, conta: string | null) =>
    poolOwner.query(
      `insert into eventos_produto (nome, conta_id, criado_em)
         select 'pagina_vista', $2::uuid, ((hoje_br() - 1)::timestamp + interval '12 hours') at time zone 'America/Sao_Paulo' from generate_series(1, $1::int)`,
      [n, conta],
    );
  const alertas = () => emails.filter((e) => e.assunto.startsWith("Telemetria"));
  let log: ReturnType<typeof vi.spyOn>;
  const logsVolume = () => log.mock.calls.filter((c: unknown[]) => (c[0] as { evento?: string } | undefined)?.evento === "telemetria_volume_alto");

  beforeEach(async () => {
    await poolOwner.query(`update "user" set "adminSistema" = true where email = 'ga@a.com'`);
    log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => log.mockRestore());

  test("no limite não alerta; hoje e anteontem não contam", async () => {
    await eventosOntem(LIMITE_EVENTOS_ANONIMOS, null);
    await poolOwner.query(`insert into eventos_produto (nome, criado_em) select 'pagina_vista', now() from generate_series(1, 10)`);
    await poolOwner.query(
      `insert into eventos_produto (nome, criado_em) select 'pagina_vista', (hoje_br() - 1)::timestamp at time zone 'America/Sao_Paulo' - interval '1 second' from generate_series(1, 10)`,
    );
    const r = await rodar();
    expect(r).toMatchObject({ eventosOntem: LIMITE_EVENTOS_ANONIMOS, eventosAnonimosOntem: LIMITE_EVENTOS_ANONIMOS, falhas: 0 });
    expect(alertas()).toEqual([]);
    expect(logsVolume()).toEqual([]);
  });

  test("acima do limite de anônimos: log só com contagens e um e-mail ao administrador", async () => {
    await eventosOntem(LIMITE_EVENTOS_ANONIMOS + 1, null);
    await eventosOntem(3, s.contaA);
    await rodar();
    expect(logsVolume()).toEqual([[{ onde: "rotina", evento: "telemetria_volume_alto", anonimos: LIMITE_EVENTOS_ANONIMOS + 1, total: LIMITE_EVENTOS_ANONIMOS + 4 }]]);
    expect(alertas().map((e) => e.para)).toEqual(["ga@a.com"]);
  });

  test("acima do limite total (com conta) alerta; a segunda execução no dia não manda outro e-mail", async () => {
    await eventosOntem(LIMITE_EVENTOS_TOTAL + 1, s.contaA);
    await rodar();
    await rodar();
    expect(alertas()).toHaveLength(1);
    expect(logsVolume()).toHaveLength(2);
  });

  test("falha no e-mail não derruba a rotina e a próxima execução tenta de novo", async () => {
    await eventosOntem(LIMITE_EVENTOS_ANONIMOS + 1, null);
    const r = await rotinaAssinaturas({
      pool: poolSystem, asaas: criarAsaas(TEST_ENV, falso.fetch), s3, appUrl: TEST_ENV.APP_URL,
      enviar: async () => { throw new Error("resend fora"); },
    });
    expect(r).toMatchObject({ falhas: 1, eventosAnonimosOntem: LIMITE_EVENTOS_ANONIMOS + 1 });
    await rodar();
    expect(alertas()).toHaveLength(1);
  });
});
