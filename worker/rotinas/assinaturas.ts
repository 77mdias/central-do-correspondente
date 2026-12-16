import type { Pool } from "pg";
import { ehPaga } from "../../src/regras/assinatura";
import { dataBr } from "../../src/regras/datas";
import { PLANOS } from "../../src/regras/planos";
import type { Asaas } from "../asaas";
import { aplicarSituacao, Divergencia, emSistema, lerAsaas, travarConta } from "../assinatura";
import type { EnviarEmail } from "../email";
import { emailAvisoExclusao, emailContaCancelada, emailVolumeTelemetria } from "../emails";
import { registrarErro } from "../log";
import type { S3 } from "../s3";

// Rotina diária das assinaturas (ARQUITETURA §3.4 e §3.7), no cron das 3h de Brasília, depois da de anexos.
// Como app_system, uma conta por transação: a falha de uma não para as outras. Log só com contas e contagens.

/** Exclusões por execução, para caber no tempo do cron. */
export const MAX_EXCLUSOES = 20;
const DIAS_AVISO_EXCLUSAO = 7;
/** Eventos de produto num dia acima disto disparam o alerta (T-1); o esperado são dezenas por escritório. */
export const LIMITE_EVENTOS_ANONIMOS = 5_000;
export const LIMITE_EVENTOS_TOTAL = 50_000;

export type ResultadoAssinaturas = {
  reconciliadas: number;
  mudancas: number;
  convertidas: number;
  estornos: number;
  avisos: number;
  excluidas: number;
  falhas: number;
  apagadosAntigos: number;
  eventosOntem: number;
  eventosAnonimosOntem: number;
};

type Deps = { pool: Pool; asaas: Asaas; s3: S3; enviar: EnviarEmail; appUrl: string };

const etapa = (conta: string, nome: string, resultado: string) => console.log({ onde: "rotina assinaturas", conta, etapa: nome, resultado });

async function gestor(db: Pick<Pool, "query">, conta: string) {
  const r = await db.query<{ email: string; nome: string; escritorio: string }>(
    `select u.email, u.name as nome, c.nome_escritorio as escritorio from membros m join "user" u on u.id = m.usuario_id
       join contas c on c.id = m.conta_id where m.conta_id = $1 and m.perfil = 'gestor' and m.status = 'ativo' order by m.criado_em limit 1`,
    [conta],
  );
  return r.rows[0] ?? null;
}

export async function rotinaAssinaturas({ pool, asaas, s3, enviar, appUrl }: Deps): Promise<ResultadoAssinaturas> {
  const r: ResultadoAssinaturas = { reconciliadas: 0, mudancas: 0, convertidas: 0, estornos: 0, avisos: 0, excluidas: 0, falhas: 0, apagadosAntigos: 0, eventosOntem: 0, eventosAnonimosOntem: 0 };
  const urlAssinatura = (conta: string) => `${appUrl}/e/${conta}/assinatura`;
  const falhou = (onde: string, e: unknown, conta?: string) => {
    r.falhas++;
    registrarErro(`rotina assinaturas: ${onde}`, e, { conta });
  };

  // 1 e 2. Reconciliação: cobre webhook perdido, fila pausada, a suspensão no 8º dia, o fim do cancelamento agendado e
  // a conversão (suspensa há 90 dias; e, sem assinatura, cortesia vencida há 90 dias)
  const contas = await pool.query<{ id: string }>(
    `select id from contas where status_assinatura <> 'cancelada'
        and (asaas_subscription_id is not null or ativa_ate < hoje_br() - 89) order by id`,
  );
  for (const { id } of contas.rows) {
    try {
      const s = await emSistema(pool, async (db) => {
        const k = (await travarConta(db, id))!;
        const lida = k.subscriptionId ? await lerAsaas(asaas, k) : null;
        if (lida && !lida.assinatura.deleted && Math.round(lida.assinatura.value * 100) !== PLANOS[k.plano].precoCentavos) {
          registrarErro("rotina assinaturas: valor da assinatura diferente do plano", new Error("valor divergente"), { conta: id });
        }
        const a = await aplicarSituacao(db, k, lida, "reconciliacao", { converter: true });
        if (a.convertida) {
          // para de gerar faturas no Asaas; falha aqui desfaz a conversão (tenta amanhã)
          if (k.subscriptionId) await asaas.apagarAssinatura(k.subscriptionId);
          await db.query(
            `insert into auditoria (conta_id, acao, entidade, entidade_id, detalhe) values ($1, 'alterar', 'assinatura', $1, $2)`,
            [id, JSON.stringify({ operacao: "converter_cancelada", antes: { status: k.status }, depois: { status: "cancelada", acesso_ate: k.hoje } })],
          );
        }
        return a;
      });
      r.reconciliadas++;
      if (s.mudou) r.mudancas++;
      if (s.convertida) {
        r.convertidas++;
        etapa(id, "conversao", "ok");
        const g = await gestor(pool, id);
        const data = (await pool.query<{ d: string }>("select exclusao_em($1)::text as d", [id])).rows[0]!.d;
        if (g) await enviar({ para: g.email, ...emailContaCancelada(g.nome, g.escritorio, dataBr(data), urlAssinatura(id)) }).catch((e) => falhou("e-mail da conversão", e, id));
      }
    } catch (e) {
      falhou(e instanceof Divergencia ? "assinatura não confere com a conta" : "reconciliação", e, id);
    }
  }
  await pool.query(
    `update eventos_asaas set processado_em = now(), resultado = 'reconciliacao' where processado_em is null and recebido_em < now() - interval '10 minutes'`,
  );

  // 3. Estornos da desistência que ficaram para depois (Pix sem saldo): até 30 dias
  const estornos = await pool.query<{ conta: string; fatura: string }>(
    `select a.conta_id as conta, f.fatura from auditoria a, jsonb_array_elements_text(a.detalhe->'faturas') f(fatura)
      where a.entidade = 'assinatura' and a.detalhe->>'operacao' = 'desistir' and a.criado_em > now() - interval '30 days'`,
  );
  for (const { conta, fatura } of estornos.rows) {
    try {
      const f = await asaas.fatura(fatura);
      if (ehPaga(f)) {
        await asaas.estornar(f);
        r.estornos++;
      }
    } catch (e) {
      falhou("estorno da desistência", e, conta);
    }
  }

  // 4. Aviso 7 dias antes da exclusão (o e-mail sai antes de gravar: sem envio, tenta amanhã)
  const avisar = await pool.query<{ id: string; data: string | null }>(
    `select id, exclusao_em(id)::text as data from contas
      where status_assinatura = 'cancelada' and exclusao_aviso_em is null
        and (exclusao_em(id) is null or exclusao_em(id) <= hoje_br() + $1::int)`,
    [DIAS_AVISO_EXCLUSAO],
  );
  for (const { id, data } of avisar.rows) {
    if (!data) {
      etapa(id, "aviso", "sem_data"); // cancelada sem acesso_ate nem cancelamento_pedido_em: conferência no painel
      continue;
    }
    try {
      await emSistema(pool, async (db) => {
        const g = await gestor(db, id);
        if (g) await enviar({ para: g.email, ...emailAvisoExclusao(g.nome, g.escritorio, dataBr(data), urlAssinatura(id)) });
        await db.query("select marcar_aviso_exclusao($1)", [id]);
      });
      r.avisos++;
      etapa(id, "aviso", "ok");
    } catch (e) {
      falhou("aviso de exclusão", e, id);
    }
  }

  // 5. Exclusão: Storage, Asaas e banco, nessa ordem; o banco nunca sai antes dos arquivos
  const excluir = await pool.query<{ id: string }>(
    `select id from contas where status_assinatura = 'cancelada' and exclusao_aviso_em <= hoje_br() - $1::int
        and exclusao_em(id) < hoje_br() order by id limit $2`,
    [DIAS_AVISO_EXCLUSAO, MAX_EXCLUSOES],
  );
  for (const { id } of excluir.rows) {
    let passo = "storage";
    try {
      const ok = await emSistema(pool, async (db) => {
        const k = (await travarConta(db, id))!;
        // sob a trava, a regra inteira de novo antes do Storage (corrida com um "Assinar de novo", que limpa o aviso)
        const regra = await db.query<{ ok: boolean }>(
          `select coalesce(status_assinatura = 'cancelada' and exclusao_aviso_em <= hoje_br() - $2::int
                           and exclusao_em(id) < hoje_br(), false) as ok from contas where id = $1`,
          [id, DIAS_AVISO_EXCLUSAO],
        );
        if (!regra.rows[0]!.ok) return false;
        const arquivos = await db.query<{ id: string; caminho: string }>("select id, caminho from arquivos where conta_id = $1 and apagado_em is null", [id]);
        for (const a of arquivos.rows) {
          await s3.apagar(a.caminho);
          await db.query("update arquivos set apagado_em = now() where conta_id = $1 and id = $2", [id, a.id]);
        }
        passo = "asaas";
        if (k.subscriptionId) await asaas.apagarAssinatura(k.subscriptionId);
        passo = "banco";
        return (await db.query<{ ok: boolean }>("select excluir_conta_cancelada($1) as ok", [id])).rows[0]!.ok;
      });
      etapa(id, "exclusao", ok ? "ok" : "fora_da_regra");
      if (ok) r.excluidas++;
    } catch (e) {
      etapa(id, passo, "falha");
      falhou(`exclusão (${passo})`, e, id);
    }
  }

  // 6. Volume da telemetria no dia anterior (T-1; POST /api/eventos é anônima). Acima do limite: log e um e-mail por dia
  // aos administradores. A marca do dia só fica gravada se o envio sair; senão a próxima execução tenta de novo.
  try {
    const v = (
      await pool.query<{ dia: string; anonimos: number; total: number }>(
        `select (hoje_br() - 1)::text as dia, count(*) filter (where conta_id is null)::int as anonimos, count(*)::int as total
           from eventos_produto
          where criado_em >= (hoje_br() - 1)::timestamp at time zone 'America/Sao_Paulo'
            and criado_em < hoje_br()::timestamp at time zone 'America/Sao_Paulo'`,
      )
    ).rows[0]!;
    r.eventosOntem = v.total;
    r.eventosAnonimosOntem = v.anonimos;
    if (v.anonimos > LIMITE_EVENTOS_ANONIMOS || v.total > LIMITE_EVENTOS_TOTAL) {
      console.log({ onde: "rotina", evento: "telemetria_volume_alto", anonimos: v.anonimos, total: v.total });
      await emSistema(pool, async (db) => {
        const marca = await db.query("insert into alertas_sistema (alerta, dia) values ('telemetria_volume_alto', $1) on conflict do nothing", [v.dia]);
        if (!marca.rowCount) return;
        const admins = await db.query<{ email: string }>(`select email from "user" where "adminSistema" order by email`);
        for (const a of admins.rows) await enviar({ para: a.email, ...emailVolumeTelemetria(dataBr(v.dia), v.anonimos, v.total) });
      });
    }
  } catch (e) {
    falhou("alerta de volume da telemetria", e);
  }

  // 7. Retenção: eventos do Asaas e registros de contas excluídas com mais de 5 anos (G-06), eventos de produto com
  // mais de 13 meses (M-9), registros de acesso com mais de 6 meses (Marco Civil, art. 15); limites de tentativa velhos
  const antigos = await Promise.all([
    pool.query("delete from eventos_asaas where recebido_em < now() - interval '5 years'"),
    pool.query("delete from contas_encerradas where excluida_em < hoje_br() - interval '5 years'"),
    pool.query("delete from eventos_produto where criado_em < now() - interval '13 months'"),
    pool.query("delete from registros_acesso where criado_em < now() - interval '6 months'"),
    pool.query(`delete from "rateLimit" where "lastRequest" < $1`, [Date.now() - 86_400_000]),
  ]);
  r.apagadosAntigos = antigos.slice(0, 4).reduce((n, a) => n + (a.rowCount ?? 0), 0);
  return r;
}
