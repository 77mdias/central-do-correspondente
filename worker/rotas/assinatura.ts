import { type Context, Hono } from "hono";
import type { PoolClient } from "pg";
import { z } from "zod";
import {
  ehPaga, estornoDasFaturas, fimPeriodoPago, formaPagamento, podeDesistir, primeiroPagamentoEm, somarMes, statusFatura,
} from "../../src/regras/assinatura";
import { dataBr, diasAte, somarDias } from "../../src/regras/datas";
import { formatarReais } from "../../src/regras/dinheiro";
import { mascararDocumento } from "../../src/regras/documento";
import { esquemaCancelar, esquemaPagar, esquemaTrocarPlano, type esquemaAssinatura, type esquemaDesistencia } from "../../src/regras/esquemas";
import { PLANOS, TERMOS_VERSAO } from "../../src/regras/planos";
import { ErroAsaas, formaAsaas, linkAsaasSeguro, recusaCobranca } from "../asaas";
import { aplicarSituacao, type ContaCobranca, Divergencia, emSistema, lerAsaas, reconciliarConta, travarConta } from "../assinatura";
import { type AppTipos, exigirUsuario } from "../contexto";
import { withUser } from "../db";
import { emailAutorizarEstorno, emailDesistencia } from "../emails";
import { registrarErro } from "../log";
import { registrarEvento } from "../telemetria";
import { corpo, ErroRota, ids, naoEncontrado } from "./comum";

// Assinatura do escritório, só gestor (ARQUITETURA §2.2 a §2.4, §3.5). Escreve como app_system, com a linha da conta
// travada, pelas funções de banco da cobrança. Ficam fora da checagem de conta_somente_leitura (app.ts).

export const rotasAssinatura = new Hono<AppTipos>();
rotasAssinatura.use("/contas/:contaId/assinatura", exigirUsuario);
rotasAssinatura.use("/contas/:contaId/assinatura/*", exigirUsuario);

type C = Context<AppTipos>;

/** Conta da URL, se quem pede é gestor ativo dela; senão 404 (não revela que a conta existe). */
async function contaDoGestor(c: C): Promise<string> {
  const [conta] = ids(c, "contaId");
  const r = await withUser(c.var.pools.app, c.var.usuario!.id, (db) => db.query<{ p: string | null }>("select meu_perfil($1)::text as p", [conta]));
  if (r.rows[0]?.p !== "gestor") throw naoEncontrado();
  return conta!;
}

const auditar = (db: PoolClient, c: C, conta: string, detalhe: Record<string, unknown>) =>
  db.query(`insert into auditoria (conta_id, usuario_id, acao, entidade, entidade_id, detalhe) values ($1, $2, 'alterar', 'assinatura', $1, $3)`, [
    conta,
    c.var.usuario!.id,
    JSON.stringify(detalhe),
  ]);

/** Erros de rota e do Asaas viram resposta (o que fez a transação desfazer). */
async function responder(c: C, conta: string | null, fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ErroRota) return c.json(e.corpo, e.status);
    if (e instanceof ErroAsaas) {
      // a transação já desfez: o evento vai sozinho, pelo pool
      await registrarEvento(c.var.pools.system, "asaas_erro", conta, { operacao: e.operacao, codigo_http: e.status }, "gestor");
      registrarErro(`asaas ${e.operacao}`, e, { conta });
      return e.status === 0 && !c.env.ASAAS_API_KEY ? c.json({ erro: "asaas_nao_configurado" }, 503) : c.json({ erro: "asaas_indisponivel" }, 502);
    }
    if (e instanceof Divergencia) {
      registrarErro("asaas: assinatura não confere com a conta", e, { conta });
      return c.json({ erro: "asaas_indisponivel" }, 502);
    }
    throw e;
  }
}

const exigirAssinatura = (conta: ContaCobranca) => {
  if (!conta.subscriptionId) throw new ErroRota(409, { erro: "sem_assinatura" });
  return conta.subscriptionId;
};

// ── leitura ──

rotasAssinatura.get("/contas/:contaId/assinatura", async (c) => {
  const conta = await contaDoGestor(c).catch((e) => e as ErroRota);
  if (conta instanceof ErroRota) return c.json(conta.corpo, conta.status);
  return responder(c, conta, async () => {
    const d = (
      await c.var.pools.system.query<{ plano: keyof typeof PLANOS; status: z.infer<typeof esquemaAssinatura>["status"]; doc: string; canc: Date | null; acesso: string | null; sub: string | null; customer: string | null; hoje: string }>(
        `select plano, status_assinatura as status, documento_titular as doc, cancelamento_pedido_em as canc, acesso_ate::text as acesso,
                asaas_subscription_id as sub, asaas_customer_id as customer, hoje_br()::text as hoje from contas where id = $1`,
        [conta],
      )
    ).rows[0]!;
    let lida = null;
    if (d.sub) {
      // A-04: dados da fatura lidos ao vivo, só pelo servidor e só para o gestor (1 ou 2 chamadas por abertura)
      lida = await lerAsaas(c.var.asaas, { id: conta, subscriptionId: d.sub, customerId: d.customer } as ContaCobranca);
    }
    const faturas = lida?.faturas ?? [];
    const ultima = [...faturas].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).at(-1);
    const primeiro = primeiroPagamentoEm(faturas);
    const estorno = estornoDasFaturas(faturas);
    const viva = lida && !lida.assinatura.deleted;
    const corpoResp: z.infer<typeof esquemaAssinatura> = {
      plano: d.plano,
      status: d.status,
      valorCentavos: viva ? Math.round(lida!.assinatura.value * 100) : PLANOS[d.plano].precoCentavos,
      documentoMascarado: mascararDocumento(d.doc),
      proximoVencimento: viva && lida!.assinatura.status === "ACTIVE" ? lida!.assinatura.nextDueDate : null,
      ultimaFatura:
        ultima && linkAsaasSeguro(ultima.invoiceUrl)
          ? {
              vencimento: ultima.dueDate,
              valorCentavos: Math.round(ultima.value * 100),
              status: statusFatura(ultima, d.hoje),
              url: ultima.invoiceUrl,
              forma: ultima.billingType === "PIX" ? "pix" : ultima.billingType === "CREDIT_CARD" ? "cartao" : null,
            }
          : null,
      canceladaEm: d.canc ? d.canc.toISOString() : null,
      acessoAte: d.acesso,
      primeiroPagamentoEm: primeiro,
      podeDesistir: d.status !== "cancelada" && podeDesistir(primeiro, d.hoje),
      estorno: estorno ? { status: estorno } : null,
    };
    return c.json(corpoResp);
  });
});

// ── pagar / assinar de novo (§2.2) ──

rotasAssinatura.post("/contas/:contaId/assinatura", async (c) => {
  const recusa = recusaCobranca(c.env);
  if (recusa) return c.json({ erro: recusa }, 503);
  const conta = await contaDoGestor(c).catch((e) => e as ErroRota);
  if (conta instanceof ErroRota) return c.json(conta.corpo, conta.status);
  const pedido = esquemaPagar.safeParse(await c.req.json().catch(() => null));
  if (!pedido.success) return c.json({ erro: "validacao", campos: ["forma"] }, 400);
  const billingType = formaAsaas(pedido.data.forma);
  const u = c.var.usuario!;
  // a cobrança só sai com a versão atual dos termos aceita (a SPA já pede o aceite; aqui é a barreira do servidor)
  const termos = await c.var.pools.system.query<{ v: string | null }>(`select "termosVersao" as v from "user" where id = $1`, [u.id]);
  if (termos.rows[0]?.v !== TERMOS_VERSAO) return c.json({ erro: "termos_pendentes" }, 409);
  const asaas = c.var.asaas;
  return responder(c, conta, async () => {
    const sub = await emSistema(c.var.pools.system, async (db) => {
      const k = (await travarConta(db, conta))!;
      if (k.subscriptionId) {
        const a = await asaas.assinatura(k.subscriptionId);
        if (!a.deleted && a.status === "ACTIVE") {
          // repetir não gera outra (G-04 item 7); a forma escolhida vale para as próximas faturas
          if (a.billingType !== billingType) await asaas.atualizarAssinatura(k.subscriptionId, { billingType });
          return k.subscriptionId;
        }
        if (!a.deleted && a.status === "INACTIVE" && k.status !== "cancelada") throw new ErroRota(409, { erro: "cancelamento_agendado" });
      }
      const doc = (await db.query<{ doc: string }>("select documento_titular as doc from contas where id = $1", [conta])).rows[0]!.doc;
      // sem id guardado: procura antes de criar (um commit que falhou não duplica cliente nem assinatura no Asaas)
      const customer =
        k.customerId ?? (await asaas.clientePorReferencia(conta)) ?? (await asaas.criarCliente({ name: u.nome, cpfCnpj: doc, email: u.email, externalReference: conta }));
      const plano = PLANOS[k.plano];
      const orfa = await asaas.assinaturaAtivaDaConta(customer, conta);
      // criada antes de um commit que falhou: segue com a forma escolhida agora
      if (orfa) await asaas.atualizarAssinatura(orfa, { billingType });
      const id =
        orfa ??
        (await asaas.criarAssinatura({
          customer,
          value: plano.precoCentavos / 100,
          // quem sai de cortesia paga a primeira no dia seguinte ao fim dela
          nextDueDate: k.ativaAte && k.ativaAte >= k.hoje ? somarDias(k.ativaAte, 1) : k.hoje,
          externalReference: conta,
          description: `Central do Correspondente - plano ${plano.nome}`,
          billingType,
        }));
      await db.query("select aplicar_assinatura_asaas($1, $2, $3)", [conta, customer, id]);
      if (k.status === "cancelada") {
        // assinar de novo: pendente até o pagamento
        await db.query("select aplicar_situacao_assinatura($1, 'pendente', null)", [conta]);
        await registrarEvento(db, "status_conta_mudou", conta, { de: "cancelada", para: "pendente", causa: "reconciliacao" }, "gestor");
      }
      return id;
    });
    const aberta = (await asaas.faturas(sub)).filter((f) => f.status === "PENDING" || f.status === "OVERDUE").sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
    if (!aberta) return c.json({ erro: "sem_fatura_em_aberto" }, 409);
    if (aberta.billingType !== billingType) await asaas.formaDaFatura(aberta.id, billingType);
    if (!linkAsaasSeguro(aberta.invoiceUrl)) {
      registrarErro("asaas: link de fatura fora do domínio do Asaas", new Error("link recusado"), { conta });
      return c.json({ erro: "asaas_indisponivel" }, 502);
    }
    return c.json({ faturaUrl: aberta.invoiceUrl });
  });
});

// ── "Já paguei" (§3.5): no máximo 1 conferência a cada 30 s por conta ──

rotasAssinatura.post("/contas/:contaId/assinatura/conferir", async (c) => {
  const conta = await contaDoGestor(c).catch((e) => e as ErroRota);
  if (conta instanceof ErroRota) return c.json(conta.corpo, conta.status);
  // marca antes de chamar o Asaas, em transação própria: com o Asaas fora, o limite continua valendo
  const vez = await c.var.pools.system.query<{ tentarEm: Date | null }>(
    `with marca as (update contas set ultima_conferencia_em = now()
                     where id = $1 and (ultima_conferencia_em is null or ultima_conferencia_em <= now() - interval '30 seconds') returning id)
     select case when exists (select 1 from marca) then null else ultima_conferencia_em + interval '30 seconds' end as "tentarEm"
       from contas where id = $1`,
    [conta],
  );
  const tentarEm = vez.rows[0]?.tentarEm;
  if (tentarEm) return c.json({ erro: "aguarde", tentarEm: tentarEm.toISOString() }, 429);
  return responder(c, conta, async () => {
    const r = await reconciliarConta(c.var.pools.system, c.var.asaas, conta, "reconciliacao");
    return c.json({ status: r!.status });
  });
});

// ── troca de plano (§2.3, D-30) ──

rotasAssinatura.post("/contas/:contaId/assinatura/plano", async (c) => {
  const conta = await contaDoGestor(c).catch((e) => e as ErroRota);
  if (conta instanceof ErroRota) return c.json(conta.corpo, conta.status);
  return responder(c, conta, async () => {
    const { plano } = await corpo(c, esquemaTrocarPlano);
    const r = await emSistema(c.var.pools.system, async (db) => {
      const k = (await travarConta(db, conta))!;
      if (k.plano === plano) return { plano, desativados: 0 };
      if (k.subscriptionId) {
        const a = await c.var.asaas.assinatura(k.subscriptionId);
        // valor novo só nas próximas faturas geradas (sem updatePendingPayments); falha aqui desfaz tudo
        if (!a.deleted) await c.var.asaas.atualizarAssinatura(k.subscriptionId, { value: PLANOS[plano].precoCentavos / 100 });
      }
      const n = (await db.query<{ n: number }>("select trocar_plano($1, $2::plano) as n", [conta, plano])).rows[0]!.n;
      await auditar(db, c, conta, { operacao: "trocar_plano", antes: { plano: k.plano }, depois: { plano } });
      await registrarEvento(db, "plano_trocado", conta, { de: k.plano, para: plano, acessos_desativados: n }, "gestor");
      return { plano, desativados: n };
    });
    return c.json(r);
  });
});

// ── cancelar (§2.4): Asaas para de gerar faturas, acesso até o fim do período pago ──

rotasAssinatura.post("/contas/:contaId/assinatura/cancelar", async (c) => {
  const conta = await contaDoGestor(c).catch((e) => e as ErroRota);
  if (conta instanceof ErroRota) return c.json(conta.corpo, conta.status);
  return responder(c, conta, async () => {
    const { motivo } = await corpo(c, esquemaCancelar);
    const r = await emSistema(c.var.pools.system, async (db) => {
      const k = (await travarConta(db, conta))!;
      const sub = exigirAssinatura(k);
      if (k.status === "cancelada") throw new ErroRota(409, { erro: "ja_cancelada" });
      if (k.cancelamentoPedidoEm) return { acessoAte: k.acessoAte ?? k.hoje }; // repetido
      const lida = await lerAsaas(c.var.asaas, k);
      const fim = fimPeriodoPago(lida.faturas);
      await c.var.asaas.atualizarAssinatura(sub, { status: "INACTIVE" });
      // INACTIVE não mexe nas faturas já geradas: apaga as do período seguinte (as vencidas continuam devidas)
      const apagar = lida.faturas.filter((f) => f.status === "PENDING" && (fim === null || f.dueDate > fim));
      for (const f of apagar) await c.var.asaas.apagarFatura(f.id);
      await db.query("select agendar_cancelamento($1, $2::date)", [conta, fim]);
      const restantes = lida.faturas.filter((f) => !apagar.includes(f));
      await aplicarSituacao(db, { ...k, acessoAte: fim }, { assinatura: { ...lida.assinatura, status: "INACTIVE" }, faturas: restantes }, "reconciliacao");
      await auditar(db, c, conta, {
        operacao: "cancelar",
        motivo: motivo ?? null,
        faturasApagadas: apagar.map((f) => f.id),
        antes: { status: k.status, acesso_ate: k.acessoAte },
        depois: { acesso_ate: fim },
      });
      const primeiro = primeiroPagamentoEm(lida.faturas);
      await registrarEvento(db, "assinatura_cancelada", conta, { motivo: motivo ?? null, dias_desde_ativacao: primeiro ? -diasAte(primeiro, k.hoje) : null }, "gestor");
      // sem fatura paga não há período a respeitar: só leitura desde já
      return { acessoAte: fim ?? k.hoje };
    });
    return c.json(r);
  });
});

// ── voltar a assinar durante o agendamento (§2.4): sem cobrança nova ──

rotasAssinatura.post("/contas/:contaId/assinatura/retomar", async (c) => {
  const conta = await contaDoGestor(c).catch((e) => e as ErroRota);
  if (conta instanceof ErroRota) return c.json(conta.corpo, conta.status);
  return responder(c, conta, async () => {
    const r = await emSistema(c.var.pools.system, async (db) => {
      const k = (await travarConta(db, conta))!;
      if (!k.subscriptionId || !k.cancelamentoPedidoEm || !k.acessoAte || k.acessoAte < k.hoje || k.status === "cancelada") {
        throw new ErroRota(409, { erro: "sem_cancelamento_agendado" });
      }
      const ult = await db.query<{ f: string[] | null }>(
        `select array(select jsonb_array_elements_text(detalhe->'faturasApagadas')) as f from auditoria
          where conta_id = $1 and entidade = 'assinatura' and detalhe->>'operacao' = 'cancelar' order by criado_em desc limit 1`,
        [conta],
      );
      const apagadas = ult.rows[0]?.f ?? [];
      const proxima = somarDias(k.acessoAte, 1);
      // a fatura apagada volta e cobre o dia seguinte ao fim do período; a recorrência segue do mês depois dela
      // (conferir no sandbox: INACTIVE → ACTIVE com esse vencimento e o restore da fatura)
      await c.var.asaas.atualizarAssinatura(k.subscriptionId, { status: "ACTIVE", nextDueDate: apagadas.length ? somarMes(proxima) : proxima });
      for (const id of apagadas) await c.var.asaas.restaurarFatura(id);
      await db.query("select desfazer_cancelamento($1)", [conta]);
      const lida = await lerAsaas(c.var.asaas, k);
      const s = await aplicarSituacao(db, { ...k, acessoAte: null }, lida, "reconciliacao");
      await auditar(db, c, conta, { operacao: "retomar", faturasRestauradas: apagadas, antes: { acesso_ate: k.acessoAte }, depois: { acesso_ate: null } });
      return { status: s.status };
    });
    return c.json(r);
  });
});

// ── desistir com estorno (§2.4, CDC art. 49): até 7 dias da confirmação do primeiro pagamento ──

rotasAssinatura.post("/contas/:contaId/assinatura/desistir", async (c) => {
  const conta = await contaDoGestor(c).catch((e) => e as ErroRota);
  if (conta instanceof ErroRota) return c.json(conta.corpo, conta.status);
  return responder(c, conta, async () => {
    const r = await emSistema(c.var.pools.system, async (db) => {
      const k = (await travarConta(db, conta))!;
      const sub = exigirAssinatura(k);
      const lida = await lerAsaas(c.var.asaas, k);
      const primeiro = primeiroPagamentoEm(lida.faturas);
      if (k.status === "cancelada" || !podeDesistir(primeiro, k.hoje)) throw new ErroRota(409, { erro: "fora_do_prazo" });
      const pagas = lida.faturas.filter(ehPaga);
      let url: string | null = null;
      for (const f of pagas) {
        try {
          url = (await c.var.asaas.estornar(f)).url ?? url;
        } catch (e) {
          // Pix logo depois do recebimento: 400 por saldo; fica em processamento e a rotina diária tenta de novo
          if (!(e instanceof ErroAsaas && e.status === 400)) throw e;
          registrarErro("asaas: estorno adiado", e, { conta });
        }
      }
      await c.var.asaas.apagarAssinatura(sub);
      await db.query("select agendar_cancelamento($1, null)", [conta]);
      await db.query("select aplicar_situacao_assinatura($1, 'cancelada', null)", [conta]);
      await auditar(db, c, conta, { operacao: "desistir", faturas: pagas.map((f) => f.id), antes: { status: k.status }, depois: { status: "cancelada" } });
      await registrarEvento(db, "status_conta_mudou", conta, { de: k.status, para: "cancelada", causa: "reconciliacao" }, "gestor");
      await registrarEvento(db, "desistencia_pedida", conta, { dias_desde_pagamento: -diasAte(primeiro!, k.hoje), forma: formaPagamento(pagas[0]?.billingType) }, "gestor");
      const resposta: z.infer<typeof esquemaDesistencia> = { estorno: { status: "em_processamento", ...(url ? { url } : {}) } };
      const nome = (await db.query<{ n: string }>("select nome_escritorio as n from contas where id = $1", [conta])).rows[0]!.n;
      const admins = (await db.query<{ email: string }>(`select email from "user" where "adminSistema" order by email`)).rows;
      const centavos = pagas.reduce((t, f) => t + Math.round((f.value ?? 0) * 100), 0);
      return { resposta, nome, hoje: k.hoje, url, admins, centavos, faturas: pagas.map((f) => f.id ?? "?") };
    });
    // confirmação imediata do pedido (Decreto 7.962/2013, art. 5º, §4º), depois de a transação gravar
    const u = c.var.usuario!;
    c.var.enviar({ para: u.email, ...emailDesistencia(u.nome, r.nome, dataBr(r.hoje), r.url) });
    // todo estorno pela API espera a autorização de ação crítica no painel do Asaas (D-44): avisa quem aprova
    for (const a of r.admins) c.var.enviar({ para: a.email, ...emailAutorizarEstorno(r.nome, formatarReais(r.centavos), r.faturas) });
    return c.json(r.resposta);
  });
});
