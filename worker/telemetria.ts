import pg, { type Pool, type PoolClient } from "pg";
import { diasAte, hojeBr } from "../src/regras/datas";
import { type EventoServidor, type PerfilEvento, type PropsServidor, propsServidor } from "../src/regras/telemetria";
import { registrarErro } from "./log";

// Eventos de servidor do TELEMETRIA_EVENTOS (fase 4) na tabela eventos_produto (M-9, ARQUITETURA §10), como app_system.
// Telemetria nunca derruba a operação: props fora do catálogo ou erro do banco vão para o log e o evento se perde.

/** status_conta do evento, da linha da conta ("cortesia": pendente que grava por ativa_ate). */
const STATUS_CONTA = `(select case when status_assinatura = 'pendente' and ativa_ate >= hoje_br() then 'cortesia'
                                   else status_assinatura::text end from contas where id = $2)`;

export type LinhaEvento = { nome: string; origem: "web" | "pwa" | null; props: Record<string, unknown> };

/** Grava eventos de uma mesma conta (ou sem conta) num comando só. Erros sobem: quem chama decide. */
export async function gravarEventos(db: Pool | PoolClient, conta: string | null, perfil: PerfilEvento | null, eventos: LinhaEvento[]) {
  await db.query(
    `insert into eventos_produto (nome, conta_id, perfil, status_conta, origem, props)
     select e.nome, $2, $3, ${STATUS_CONTA}, e.origem, e.props from jsonb_to_recordset($1::jsonb) as e(nome text, origem text, props jsonb)`,
    [JSON.stringify(eventos), conta, perfil],
  );
}

/**
 * Evento de servidor. Com `db` numa transação (PoolClient), grava junto com a ação, atrás de um savepoint: se a ação
 * desfizer, o evento some com ela; se o insert falhar, só ele é desfeito. Com o Pool, grava sozinho (fora de transação).
 */
export async function registrarEvento<E extends EventoServidor>(
  db: Pool | PoolClient,
  nome: E,
  conta: string | null,
  props: PropsServidor<E>,
  perfil: PerfilEvento | null = null,
): Promise<void> {
  const p = propsServidor(nome, props);
  if (!p) return registrarErro(`telemetria: props fora do catálogo (${nome})`, new Error("evento descartado"), { conta });
  const emTransacao = !(db instanceof pg.Pool);
  try {
    if (emTransacao) await db.query("savepoint telemetria");
    await gravarEventos(db, conta, perfil, [{ nome, origem: null, props: p }]);
    if (emTransacao) await db.query("release savepoint telemetria");
  } catch (e) {
    if (emTransacao) await db.query("rollback to savepoint telemetria").catch(() => undefined);
    registrarErro(`telemetria: evento não gravado (${nome})`, e, { conta });
  }
}

/** T-14: cortesia salva pelo painel ou pelo `conta:liberar` (os dois passam por definir_cortesia). */
export async function registrarCortesia(db: Pool | PoolClient, conta: string, ativaAte: string | null): Promise<void> {
  const dias = ativaAte ? diasAte(ativaAte, hojeBr()) : null;
  await registrarEvento(db, "cortesia_alterada", conta, { acao: dias !== null && dias >= 0 ? "definida" : "encerrada", dias }, "admin_sistema");
}

/** T-09: a conta acabou de ficar com exatamente 1 cliente (clientes importados não contam como o primeiro). */
export async function registrarPrimeiroCliente(system: Pool, conta: string, perfil: PerfilEvento): Promise<void> {
  // ativação: assinatura confirmada ou cortesia definida, o que veio primeiro (null se nenhuma ainda)
  const r = await system
    .query<{ primeiro: boolean; segundos: number | null }>(
      `select (select count(*) from clientes where conta_id = $1) = 1 as primeiro,
              extract(epoch from now() - (select min(criado_em) from eventos_produto where conta_id = $1
                and (nome = 'assinatura_ativada' or (nome = 'cortesia_alterada' and props->>'acao' = 'definida'))))::int as segundos`,
      [conta],
    )
    .catch((e) => void registrarErro("telemetria: primeiro cliente não conferido", e, { conta }));
  const l = r?.rows[0];
  if (l?.primeiro) await registrarEvento(system, "primeiro_cliente_criado", conta, { segundos_desde_ativacao: l.segundos }, perfil);
}
