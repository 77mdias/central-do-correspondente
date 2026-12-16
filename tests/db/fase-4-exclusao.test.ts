import { type Cenario, como, criarCenario, criarMembro, criarUsuario, linha, poolOwner, poolSystem } from "./ajudantes";

// M-10 (ARQUITETURA §3.7): exclusão da conta cancelada no 91º dia, só com o aviso enviado há 7 dias ou mais.

let s: Cenario;
beforeEach(async () => {
  s = await criarCenario();
});

/** Conta B cancelada com `dias` desde o último dia de acesso e o aviso enviado há `aviso` dias (null = sem aviso). */
const cancelada = (conta: string, dias: number, aviso: number | null = 7) =>
  poolOwner.query(
    `update contas set status_assinatura = 'cancelada', acesso_ate = hoje_br() - $2::int,
            exclusao_aviso_em = case when $3::int is null then null else hoje_br() - $3::int end where id = $1`,
    [conta, dias, aviso],
  );
const excluir = async (conta: string) => (await linha<{ ok: boolean }>("select excluir_conta_cancelada($1) as ok", [conta])).ok;
const existe = async (conta: string) => !!(await poolOwner.query("select 1 from contas where id = $1", [conta])).rowCount;

describe("regra da exclusão", () => {
  test("no 90º dia não exclui; no 91º exclui", async () => {
    await cancelada(s.contaB, 90);
    expect(await excluir(s.contaB)).toBe(false);
    expect(await existe(s.contaB)).toBe(true);
    await cancelada(s.contaB, 91);
    expect(await excluir(s.contaB)).toBe(true);
    expect(await existe(s.contaB)).toBe(false);
  });

  test("sem aviso, ou com aviso há menos de 7 dias, não exclui", async () => {
    await cancelada(s.contaB, 200, null);
    expect(await excluir(s.contaB)).toBe(false);
    await cancelada(s.contaB, 200, 6);
    expect(await excluir(s.contaB)).toBe(false);
    expect(await existe(s.contaB)).toBe(true);
  });

  test("desistência (acesso_ate nulo) conta do dia do pedido; sem nenhuma data, não exclui", async () => {
    await poolOwner.query(
      `update contas set status_assinatura = 'cancelada', acesso_ate = null, cancelamento_pedido_em = now() - interval '91 days',
              exclusao_aviso_em = hoje_br() - 7 where id = $1`,
      [s.contaB],
    );
    expect((await linha<{ d: string }>("select (hoje_br() - exclusao_em($1)) as d", [s.contaB])).d).toBe(1);
    await poolOwner.query("update contas set cancelamento_pedido_em = null where id = $1", [s.contaB]);
    expect(await excluir(s.contaB)).toBe(false);
  });

  test("pedido às 23h30 de Brasília conta como daquele dia, com a sessão em UTC", async () => {
    await poolOwner.query(
      `update contas set status_assinatura = 'cancelada', acesso_ate = null, cancelamento_pedido_em = '2026-12-10 23:30:00-03' where id = $1`,
      [s.contaB],
    );
    expect((await linha<{ d: string }>("select exclusao_em($1)::text as d", [s.contaB])).d).toBe("2027-03-10");
  });

  test("conta que não está cancelada não sai", async () => {
    await cancelada(s.contaB, 200);
    await poolOwner.query("update contas set status_assinatura = 'ativa' where id = $1", [s.contaB]);
    expect(await excluir(s.contaB)).toBe(false);
  });

  test("assinar de novo ou voltar a assinar limpam o aviso e tiram a conta da fila", async () => {
    await cancelada(s.contaB, 200);
    await poolSystem.query("select aplicar_assinatura_asaas($1, 'cus_1', 'sub_1')", [s.contaB]);
    await poolSystem.query("select aplicar_situacao_assinatura($1, 'pendente', null)", [s.contaB]);
    const c = await linha<{ aviso: string | null; criada: Date | null }>("select exclusao_aviso_em as aviso, assinatura_criada_em as criada from contas where id = $1", [s.contaB]);
    expect(c.aviso).toBeNull();
    expect(c.criada).not.toBeNull();
    expect(await excluir(s.contaB)).toBe(false);

    await poolOwner.query("update contas set status_assinatura = 'ativa', acesso_ate = hoje_br() + 5, cancelamento_pedido_em = now(), exclusao_aviso_em = hoje_br() where id = $1", [s.contaB]);
    await poolSystem.query("select desfazer_cancelamento($1)", [s.contaB]);
    expect((await linha<{ aviso: string | null }>("select exclusao_aviso_em as aviso from contas where id = $1", [s.contaB])).aviso).toBeNull();
  });

  test("arquivo ainda no Storage impede a exclusão (o banco nunca sai antes)", async () => {
    await cancelada(s.contaA, 200);
    await expect(excluir(s.contaA)).rejects.toThrow(/arquivos_no_storage/);
    await poolOwner.query("update arquivos set apagado_em = now() where conta_id = $1", [s.contaA]);
    expect(await excluir(s.contaA)).toBe(true);
    // a conta completa (clientes, documentos, histórico, auditoria, corretores, membros) sai sem erro de gatilho
    for (const t of ["clientes", "documentos", "arquivos", "historico", "auditoria", "corretores", "membros", "convites", "contas_config"]) {
      expect((await poolOwner.query(`select 1 from ${t} where conta_id = $1`, [s.contaA])).rowCount, t).toBe(0);
    }
  });

  test("aviso: marcar_aviso_exclusao grava hoje, só em conta cancelada", async () => {
    await expect(poolSystem.query("select marcar_aviso_exclusao($1)", [s.contaB])).rejects.toThrow(/nao_encontrado/);
    await cancelada(s.contaB, 85, null);
    await poolSystem.query("select marcar_aviso_exclusao($1)", [s.contaB]);
    expect((await linha<{ ok: boolean }>("select exclusao_aviso_em = hoje_br() as ok from contas where id = $1", [s.contaB])).ok).toBe(true);
  });
});

describe("o que fica e o que sai", () => {
  test("contas_encerradas guarda exatamente a prova mínima", async () => {
    await poolOwner.query(`update "user" set "termosVersao" = '2026-12-v2', "termosAceitosEm" = '2026-12-01T12:00:00Z' where id = $1`, [s.gB]);
    await poolSystem.query("select aplicar_assinatura_asaas($1, 'cus_b', 'sub_b')", [s.contaB]);
    await cancelada(s.contaB, 91);
    expect(await excluir(s.contaB)).toBe(true);
    const e = await linha<Record<string, unknown>>("select * from contas_encerradas where conta_id = $1", [s.contaB]);
    expect(Object.keys(e).sort()).toEqual(
      ["assinatura_criada_em", "asaas_customer_id", "cancelada_em", "conta_id", "documento_titular", "excluida_em", "nome_escritorio", "termos_aceitos_em", "termos_versao"].sort(),
    );
    expect(e).toMatchObject({ nome_escritorio: "Escritório com_corretores", documento_titular: "12345678909", asaas_customer_id: "cus_b", termos_versao: "2026-12-v2" });
    expect(e.assinatura_criada_em).not.toBeNull();
  });

  test("eventos_asaas sobrevive com conta_id nulo", async () => {
    await poolSystem.query("insert into eventos_asaas (id, tipo, conta_id) values ('evt_1', 'PAYMENT_RECEIVED', $1)", [s.contaB]);
    await cancelada(s.contaB, 91);
    await excluir(s.contaB);
    expect(await linha("select conta_id from eventos_asaas where id = 'evt_1'")).toEqual({ conta_id: null });
  });

  test("usuários: só os desta conta sem outra participação; nunca admin nem recém-cadastrado", async () => {
    const outro = await criarUsuario("duas@x.com");
    await criarMembro(s.contaB, outro, "funcionaria");
    const novoCorretor = (conta: string) => linha<{ id: string }>("insert into corretores (conta_id, nome) values ($1, 'K') returning id", [conta]).then((r) => r.id);
    await criarMembro(s.contaA, outro, "corretor", await novoCorretor(s.contaA)); // participação em outra conta
    const admin = await criarUsuario("admin@x.com");
    await poolOwner.query(`update "user" set "adminSistema" = true where id = $1`, [admin]);
    await criarMembro(s.contaB, admin, "corretor", await novoCorretor(s.contaB));
    const novo = await criarUsuario("novo@x.com"); // no meio do cadastro, sem conta
    await poolSystem.query(`insert into "session" ("expiresAt", token, "updatedAt", "userId") values (now() + interval '1 day', 'tok-gb', now(), $1)`, [s.gB]);

    await cancelada(s.contaB, 91);
    expect(await excluir(s.contaB)).toBe(true);
    const restam = (await poolOwner.query<{ id: string }>(`select id from "user" where id = any($1)`, [[s.gB, outro, admin, novo]])).rows.map((r) => r.id);
    expect(restam.sort()).toEqual([outro, admin, novo].sort());
    expect((await poolOwner.query(`select 1 from "session" where "userId" = $1`, [s.gB])).rowCount).toBe(0);
  });

  test("app_system não apaga conta direto; app_user não lê contas_encerradas", async () => {
    await expect(poolSystem.query("delete from contas where id = $1", [s.contaB])).rejects.toThrow(/permission denied/);
    await expect(como(s.gA, "select * from contas_encerradas")).rejects.toThrow(/permission denied/);
    await expect(poolSystem.query("insert into contas_encerradas (conta_id, nome_escritorio, documento_titular, excluida_em) values (gen_random_uuid(), 'x', '1', hoje_br())")).rejects.toThrow(/permission denied/);
  });

  test("app_user não executa as funções da exclusão; exclusao_em respeita a RLS", async () => {
    await cancelada(s.contaB, 10);
    await expect(como(s.gB, "select excluir_conta_cancelada($1)", [s.contaB])).rejects.toThrow(/permission denied/);
    await expect(como(s.gB, "select marcar_aviso_exclusao($1)", [s.contaB])).rejects.toThrow(/permission denied/);
    expect((await como(s.gB, "select exclusao_em($1)::text as d", [s.contaB])).rows[0].d).not.toBeNull();
    expect((await como(s.gA, "select exclusao_em($1)::text as d", [s.contaB])).rows[0].d).toBeNull(); // outra conta
  });
});
