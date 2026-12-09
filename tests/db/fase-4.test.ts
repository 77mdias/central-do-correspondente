import { type Cenario, como, criarCenario, criarUsuario, linha, poolApp, poolOwner, poolSystem } from "./ajudantes";

// Fase 4: conta_ativa nova (M-1), funções da cobrança (M-4), lembrete por e-mail (M-6) e grants de contas (M-7).

let s: Cenario;
beforeEach(async () => {
  s = await criarCenario();
});

const ativa = async (conta: string) => (await linha<{ ok: boolean }>("select conta_ativa($1) as ok", [conta])).ok;
/** Estado da conta direto, como dono (o app_system já não muda essas colunas). */
const estado = (conta: string, set: string) => poolOwner.query(`update contas set ${set} where id = $1`, [conta]);

describe("conta_ativa (M-1, RN-16)", () => {
  const casos: [string, string, boolean][] = [
    ["pendente", "status_assinatura = 'pendente', ativa_ate = null", false],
    ["ativa", "status_assinatura = 'ativa'", true],
    ["cancelamento agendado, último dia", "status_assinatura = 'ativa', acesso_ate = hoje_br(), cancelamento_pedido_em = now()", true],
    ["cancelamento agendado, depois do fim", "status_assinatura = 'ativa', acesso_ate = hoje_br() - 1, cancelamento_pedido_em = now()", false],
    ["em_atraso no 7º dia", "status_assinatura = 'em_atraso', vencimento_em_aberto = hoje_br() - 7", true],
    ["em_atraso no 8º dia", "status_assinatura = 'em_atraso', vencimento_em_aberto = hoje_br() - 8", false],
    ["em_atraso sem vencimento", "status_assinatura = 'em_atraso', vencimento_em_aberto = null", false],
    ["suspensa", "status_assinatura = 'suspensa'", false],
    ["cancelada", "status_assinatura = 'cancelada'", false],
    ["cortesia até hoje, com a conta suspensa", "status_assinatura = 'suspensa', ativa_ate = hoje_br()", true],
    ["cortesia vencida ontem", "status_assinatura = 'pendente', ativa_ate = hoje_br() - 1", false],
  ];
  test.each(casos)("%s", async (_, set, esperado) => {
    await estado(s.contaA, set);
    expect(await ativa(s.contaA)).toBe(esperado);
  });

  test("conta que não existe não grava", async () => {
    expect(await ativa("00000000-0000-0000-0000-000000000000")).toBe(false);
  });
});

describe("cobrança só pelas funções (M-4, M-7)", () => {
  const COBRANCA = [
    "plano = 'simples'", "status_assinatura = 'suspensa'", "ativa_ate = '2099-12-31'", "vencimento_em_aberto = '2026-01-01'",
    "acesso_ate = '2099-12-31'", "cancelamento_pedido_em = now()", "asaas_customer_id = 'cus_x'", "asaas_subscription_id = 'sub_x'",
  ];

  test("app_system não faz update direto em nenhuma coluna de cobrança", async () => {
    for (const set of COBRANCA) {
      await expect(poolSystem.query(`update contas set ${set} where id = $1`, [s.contaA]), set).rejects.toThrow(/permission denied/);
    }
    // nem nas demais colunas que o cadastro grava só no insert
    await expect(poolSystem.query("update contas set documento_titular = '11144477735' where id = $1", [s.contaA])).rejects.toThrow(/permission denied/);
  });

  test("app_system grava as marcas das rotinas e trava a linha", async () => {
    const c = await poolSystem.connect();
    try {
      await c.query("begin");
      await c.query("select id from contas where id = $1 for update", [s.contaA]);
      await c.query("update contas set ultima_conferencia_em = now(), ultimo_lembrete_em = hoje_br(), ultimo_dia_ativo = hoje_br() where id = $1", [s.contaA]);
      await c.query("commit");
    } finally {
      c.release();
    }
  });

  test("app_user não executa as funções da cobrança", async () => {
    for (const sql of [
      "select aplicar_assinatura_asaas($1, 'cus', 'sub')",
      "select aplicar_situacao_assinatura($1, 'ativa', null)",
      "select agendar_cancelamento($1, '2099-12-31')",
      "select desfazer_cancelamento($1)",
      "select trocar_plano($1, 'simples')",
      `select definir_cortesia($1, null, '2099-12-31', '${s.gA}')`,
    ]) {
      await expect(como(s.gA, sql, [s.contaA]), sql).rejects.toThrow(/permission denied/);
    }
  });

  test("assinatura, situação e cancelamento agendado pelas funções", async () => {
    await estado(s.contaA, "acesso_ate = hoje_br() + 3, cancelamento_pedido_em = now()");
    await poolSystem.query("select aplicar_assinatura_asaas($1, 'cus_1', 'sub_1')", [s.contaA]);
    expect(await linha("select asaas_customer_id as c, asaas_subscription_id as s, acesso_ate, cancelamento_pedido_em from contas where id = $1", [s.contaA]))
      .toEqual({ c: "cus_1", s: "sub_1", acesso_ate: null, cancelamento_pedido_em: null });

    await poolSystem.query("select aplicar_situacao_assinatura($1, 'em_atraso', hoje_br() - 2)", [s.contaA]);
    expect(await linha("select status_assinatura::text as st, vencimento_em_aberto = hoje_br() - 2 as v from contas where id = $1", [s.contaA]))
      .toEqual({ st: "em_atraso", v: true });

    await poolSystem.query("select agendar_cancelamento($1, hoje_br() + 10)", [s.contaA]);
    expect(await linha("select acesso_ate = hoje_br() + 10 as a, cancelamento_pedido_em is not null as c from contas where id = $1", [s.contaA]))
      .toEqual({ a: true, c: true });
    await poolSystem.query("select desfazer_cancelamento($1)", [s.contaA]);
    expect(await linha("select acesso_ate, cancelamento_pedido_em from contas where id = $1", [s.contaA])).toEqual({ acesso_ate: null, cancelamento_pedido_em: null });

    await expect(poolSystem.query("select aplicar_situacao_assinatura($1, 'ativa', null)", ["00000000-0000-0000-0000-000000000000"])).rejects.toThrow(/nao_encontrado/);
  });

  test("a mesma assinatura do Asaas não serve a duas contas (M-2)", async () => {
    await poolSystem.query("select aplicar_assinatura_asaas($1, 'cus_1', 'sub_1')", [s.contaA]);
    await expect(poolSystem.query("select aplicar_assinatura_asaas($1, 'cus_2', 'sub_1')", [s.contaB])).rejects.toThrow(/duplicate key/);
    await expect(poolSystem.query("select aplicar_assinatura_asaas($1, 'cus_1', 'sub_2')", [s.contaB])).rejects.toThrow(/duplicate key/);
  });

  test("volta para o Simples desativa funcionária e corretores e revoga convites antes de mudar o plano", async () => {
    await poolSystem.query(
      "insert into convites (conta_id, email, perfil, corretor_id, token_hash, convidado_por) values ($1, 'novo@a.com', 'corretor', $2, 'h1', $3)",
      [s.contaA, s.corretor1A, s.gA],
    );
    expect(await linha("select trocar_plano($1, 'simples') as n", [s.contaA])).toEqual({ n: 3 });
    expect(await linha("select plano::text as p from contas where id = $1", [s.contaA])).toEqual({ p: "simples" });
    expect(await linha("select count(*)::int as n from membros where conta_id = $1 and status = 'ativo'", [s.contaA])).toEqual({ n: 1 });
    expect(await linha("select revogado_em is not null as r from convites where token_hash = 'h1'")).toEqual({ r: true });
    // mesmo plano: nada; subir: ninguém é reativado
    expect(await linha("select trocar_plano($1, 'simples') as n", [s.contaA])).toEqual({ n: 0 });
    expect(await linha("select trocar_plano($1, 'com_corretores') as n", [s.contaA])).toEqual({ n: 0 });
    expect(await linha("select count(*)::int as n from membros where conta_id = $1 and status = 'ativo'", [s.contaA])).toEqual({ n: 1 });
  });

  describe("definir_cortesia", () => {
    let admin: string;
    beforeEach(async () => {
      admin = await criarUsuario("admin@sistema.com");
      await poolOwner.query(`update "user" set "adminSistema" = true where id = $1`, [admin]);
    });

    test("confere o administrador dentro da função", async () => {
      await expect(poolSystem.query("select definir_cortesia($1, null, '2099-12-31', $2)", [s.contaA, s.gA])).rejects.toThrow(/sem_permissao/);
    });

    test("recusa data nova no passado e aceita repetir a atual", async () => {
      await expect(poolSystem.query("select definir_cortesia($1, null, hoje_br() - 1, $2)", [s.contaA, admin])).rejects.toThrow(/data_no_passado/);
      await estado(s.contaA, "ativa_ate = '2026-01-01'");
      await poolSystem.query("select definir_cortesia($1, 'com_corretores', '2026-01-01', $2)", [s.contaA, admin]);
    });

    test("muda plano e cortesia e grava auditoria com antes e depois", async () => {
      await poolSystem.query("select definir_cortesia($1, 'simples', '2099-12-31', $2)", [s.contaA, admin]);
      expect(await linha("select plano::text as p, ativa_ate::text as a from contas where id = $1", [s.contaA])).toEqual({ p: "simples", a: "2099-12-31" });
      expect(await linha("select usuario_id, detalhe from auditoria where conta_id = $1 and entidade = 'cortesia'", [s.contaA])).toEqual({
        usuario_id: admin,
        detalhe: { antes: { plano: "com_corretores", ativa_ate: null }, depois: { plano: "simples", ativa_ate: "2099-12-31" } },
      });
      await poolSystem.query("select definir_cortesia($1, null, null, $2)", [s.contaA, admin]);
      expect(await linha("select ativa_ate from contas where id = $1", [s.contaA])).toEqual({ ativa_ate: null });
    });
  });
});

describe("lembrete por e-mail (M-6)", () => {
  const lembrete = async (usuario: string) =>
    (await linha<{ l: boolean }>("select lembrete_email as l from membros where conta_id = $1 and usuario_id = $2", [s.contaA, usuario])).l;

  test("gestor muda só a própria preferência, nunca a da funcionária", async () => {
    await como(s.gA, "select definir_lembrete_email($1, false)", [s.contaA]);
    expect(await lembrete(s.gA)).toBe(false);
    expect(await lembrete(s.fA)).toBe(true);
    await expect(como(s.gA, "update membros set lembrete_email = false where usuario_id = $1", [s.fA])).rejects.toThrow(/permission denied/);
    expect(await lembrete(s.fA)).toBe(true);
  });

  test("funcionária desliga o e-mail com a conta suspensa", async () => {
    await estado(s.contaA, "status_assinatura = 'suspensa', ativa_ate = null");
    await como(s.fA, "select definir_lembrete_email($1, false)", [s.contaA]);
    expect(await lembrete(s.fA)).toBe(false);
  });

  test("quem não é da conta recebe sem_permissao", async () => {
    await expect(como(s.gB, "select definir_lembrete_email($1, false)", [s.contaA])).rejects.toThrow(/sem_permissao/);
  });
});

describe("leitura de contas pelo app_user (M-7)", () => {
  test("ninguém lê documento_titular nem ids do Asaas", async () => {
    for (const col of ["documento_titular", "asaas_customer_id", "asaas_subscription_id", "ultimo_lembrete_em"]) {
      for (const u of [s.gA, s.fA, s.c1A]) {
        await expect(como(u, `select ${col} from contas where id = $1`, [s.contaA]), col).rejects.toThrow(/permission denied/);
      }
    }
    await expect(como(s.gA, "select * from contas")).rejects.toThrow(/permission denied/);
  });

  test("todo membro lê o que as telas usam", async () => {
    await estado(s.contaA, "status_assinatura = 'em_atraso', vencimento_em_aberto = hoje_br() - 1");
    const r = await como(
      s.c1A,
      "select nome_escritorio, plano::text, status_assinatura::text, ativa_ate, vencimento_em_aberto is not null as v, acesso_ate, cancelamento_pedido_em from contas where id = $1",
      [s.contaA],
    );
    expect(r.rows[0]).toMatchObject({ plano: "com_corretores", status_assinatura: "em_atraso", v: true, acesso_ate: null });
    // o rename do gestor continua (precisa ler id na política)
    await como(s.gA, "update contas set nome_escritorio = 'Renomeado' where id = $1", [s.contaA]);
    expect(await linha("select nome_escritorio as n from contas where id = $1", [s.contaA])).toEqual({ n: "Renomeado" });
  });
});

test("eventos_asaas guarda ids e o resultado, sem o corpo (M-3)", async () => {
  await poolSystem.query(
    `insert into eventos_asaas (id, tipo, conta_id, pagamento_id, assinatura_id, status, valor_centavos, vencimento, external_reference, resultado)
     values ('evt_1', 'PAYMENT_RECEIVED', $1, 'pay_1', 'sub_1', 'RECEIVED', 14900, '2026-12-10', $2, 'aplicado')`,
    [s.contaA, s.contaA],
  );
  expect(await linha("select count(*)::int as n from information_schema.columns where table_name = 'eventos_asaas' and column_name = 'payload'")).toEqual({ n: 0 });
  // o app_user segue sem acesso
  await expect(poolApp.query("select 1 from eventos_asaas")).rejects.toThrow(/permission denied/);
});
