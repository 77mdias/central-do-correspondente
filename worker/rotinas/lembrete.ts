import type { Pool } from "pg";
import { type Etapa, ETAPAS_FIM } from "../../src/regras/catalogo";
import { situacaoCobranca } from "../../src/regras/processo";
import type { EnviarEmail } from "../email";
import { emailLembrete, tituloLembrete } from "../emails";
import { registrarErro } from "../log";
import type { EnviarPush } from "../push";
import { registrarEvento } from "../telemetria";

export type ResultadoLembrete = { contas: number; comCobranca: number; push: number; emails: number; expiradas: number; falhas: number };

type Deps = { pool: Pool; enviar: EnviarEmail; enviarPush: EnviarPush | null; appUrl: string };

/**
 * Lembrete diário (RF-35, H5, D-45): Cron 11h UTC = 8h de Brasília, como app_system e sempre com conta_id explícito.
 * Só contas que gravam (`conta_ativa`: nunca pendente, suspensa ou cancelada), só gestor e funcionária ativos, só
 * a quantidade e o link (nada de nome, CPF ou valor). A contagem usa a mesma regra da tela Cobrar hoje
 * (`situacaoCobranca`). `ultimo_lembrete_em` marca a conta antes do envio: rodar duas vezes no dia não repete.
 */
export async function rotinaLembrete({ pool, enviar, enviarPush, appUrl }: Deps): Promise<ResultadoLembrete> {
  const r: ResultadoLembrete = { contas: 0, comCobranca: 0, push: 0, emails: 0, expiradas: 0, falhas: 0 };
  const app = appUrl.replace(/\/$/, "");
  const contas = await pool.query<{ id: string; nome: string; hoje: string }>(
    `select id, nome_escritorio as nome, hoje_br()::text as hoje from contas
      where conta_ativa(id) and ultimo_lembrete_em is distinct from hoje_br() order by id`,
  );
  for (const conta of contas.rows) {
    try {
      // contar é só leitura: um erro aqui não queima o dia
      const qtd = await contarCobrancas(pool, conta.id, conta.hoje);
      // a marca é o "cadeado" do dia: só quem a gravou envia (rotina repetida ou duas instâncias). Uma falha depois
      // dela perde o lembrete do dia, de propósito: melhor um a menos que dois
      const marcou = await pool.query(`update contas set ultimo_lembrete_em = hoje_br() where id = $1 and ultimo_lembrete_em is distinct from hoje_br()`, [
        conta.id,
      ]);
      if (!marcou.rowCount) continue;
      r.contas++;
      if (qtd === 0) continue;
      r.comCobranca++;
      const membros = await pool.query<{ usuario_id: string; perfil: "gestor" | "funcionaria"; nome: string; email: string; lembrete_email: boolean }>(
        `select m.usuario_id, m.perfil::text as perfil, u.name as nome, u.email, m.lembrete_email
           from membros m join "user" u on u.id = m.usuario_id
          where m.conta_id = $1 and m.status = 'ativo' and m.perfil in ('gestor', 'funcionaria')`,
        [conta.id],
      );
      const titulo = tituloLembrete(qtd);
      // tópico do push: identifica o escritório para trocar a notificação pendente, sem mandar o id em claro
      const tag = await topico(conta.id);
      const urlCobrar = `${app}/e/${conta.id}/cobrar?origem=email`;
      for (const m of membros.rows) {
        let pushEnviado = false;
        if (enviarPush) {
          const inscricoes = await pool.query<{ endpoint: string; chaves: { p256dh: string; auth: string } }>(
            "select endpoint, chaves from push_inscricoes where usuario_id = $1",
            [m.usuario_id],
          );
          for (const i of inscricoes.rows) {
            const res = await enviarPush(
              { endpoint: i.endpoint, keys: i.chaves },
              { titulo, corpo: "Toque para abrir Cobrar hoje.", url: `/e/${conta.id}/cobrar?origem=push`, tag },
            ).catch((e) => {
              registrarErro("lembrete: push não enviado", e, { conta: conta.id });
              return "falhou" as const;
            });
            if (res === "enviado") {
              r.push++;
              pushEnviado = true;
            } else if (res === "expirada") {
              r.expiradas++;
              await pool.query("delete from push_inscricoes where endpoint = $1", [i.endpoint]);
            } else r.falhas++;
          }
        }
        // telemetria por pessoa, não por aparelho (o funil conta quem recebeu)
        if (pushEnviado) await registrarEvento(pool, "lembrete_enviado", conta.id, { canal: "push", qtd_cobrancas: qtd }, m.perfil);
        if (m.lembrete_email) {
          await enviar({ para: m.email, ...emailLembrete(m.nome, conta.nome, qtd, urlCobrar, `${app}/e/${conta.id}/avisos`) })
            .then(async () => {
              r.emails++;
              await registrarEvento(pool, "lembrete_enviado", conta.id, { canal: "email", qtd_cobrancas: qtd }, m.perfil);
            })
            .catch((e) => {
              r.falhas++;
              registrarErro("lembrete: e-mail não enviado", e, { conta: conta.id });
            });
        }
      }
    } catch (e) {
      r.falhas++;
      registrarErro("lembrete: conta", e, { conta: conta.id });
    }
  }
  return r;
}

/** Primeiros 32 hex do SHA-256 do id da conta: o `topic` do Web Push aceita até 32 caracteres. */
async function topico(conta: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`lembrete:${conta}`)));
  return [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Quantas cobranças a tela Cobrar hoje mostraria hoje (RN-04): mesma função, mesmos números. */
async function contarCobrancas(pool: Pool, conta: string, hoje: string): Promise<number> {
  const clientes = await pool.query<{ etapa: Etapa; proximaCobranca: string | null; documentos: Record<string, string | null> }>(
    `select c.etapa, to_char(c.proxima_cobranca, 'YYYY-MM-DD') as "proximaCobranca",
            coalesce((select jsonb_object_agg(d.tipo, to_char(d.recebido_em, 'YYYY-MM-DD')) from documentos d where d.cliente_id = c.id), '{}') as documentos
       from clientes c
      where c.conta_id = $1 and c.etapa <> all($2::etapa[]) and coalesce(c.proxima_cobranca, hoje_br()) <= hoje_br()`,
    [conta, ETAPAS_FIM],
  );
  return clientes.rows.filter((c) => situacaoCobranca(c, hoje)?.vence).length;
}
