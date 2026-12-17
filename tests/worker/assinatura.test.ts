import { fimPeriodoPago, somarMes } from "../../src/regras/assinatura";
import { somarDias } from "../../src/regras/datas";
import { linha, poolOwner } from "../db/ajudantes";
import { TEST_ENV } from "../test-env";
import { asaasFalso } from "./asaas-falso";
import { escritorio, hojeBanco } from "./cenario";

// Fase 4, PR 2: assinatura no Asaas (dublê), webhook com os requisitos do G-04, "Já paguei", D-30, cancelar,
// retomar, desistir e o 403 conta_somente_leitura.

beforeEach(async () => {
  await poolOwner.query("truncate eventos_asaas");
});

async function montar(envExtra: Parameters<typeof escritorio>[0] = {}) {
  const falso = asaasFalso();
  const e = await escritorio(envExtra, { fetchAsaas: falso.fetch });
  await poolOwner.query("update contas set ativa_ate = null where id = $1", [e.conta]); // pendente, sem cortesia
  const hoje = await hojeBanco();
  const url = (sufixo = "") => `/api/contas/${e.conta}/assinatura${sufixo}`;
  // pagar (sufixo vazio) leva a forma escolhida (D-44); as outras ações vão sem corpo, salvo o que o teste mandar
  const post = (sufixo = "", body: unknown = sufixo === "" ? { forma: "cartao" } : undefined, cookie = e.g) =>
    e.req(url(sufixo), { method: "POST", body, cookie });
  return { ...e, falso, hoje, url, post };
}
type T = Awaited<ReturnType<typeof montar>>;

const situacao = (conta: string) =>
  linha<{ s: string; v: string | null }>("select status_assinatura as s, vencimento_em_aberto::text as v from contas where id = $1", [conta]);

const webhook = (t: T, corpo: unknown, token: string | null = TEST_ENV.ASAAS_WEBHOOK_TOKEN) =>
  t.bruto("/api/webhooks/asaas", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { "asaas-access-token": token } : {}) },
    body: JSON.stringify(corpo),
  });
let nEvento = 0;
const evento = (event: string, f: { id: string; subscription: string }) => ({ id: `evt_${Date.now()}_${++nEvento}`, event, payment: { id: f.id, subscription: f.subscription, status: "RECEIVED", value: 999 } });

/** Assina e paga a primeira fatura (Pix, hoje), com a conta ativa pelo webhook. */
async function assinadaEPaga(t: T, { confirmada = t.hoje, forma = "PIX" } = {}) {
  expect((await t.post()).status).toBe(200);
  const sub = t.falso.assinaturaDe(t.conta);
  const f = t.falso.faturasDe(sub.id)[0]!;
  t.falso.pagar(f, confirmada, forma);
  expect((await webhook(t, evento("PAYMENT_RECEIVED", f))).status).toBe(200);
  return { sub, f };
}

describe("pagar (POST …/assinatura, RF-70)", () => {
  test("cria cliente e assinatura (UNDEFINED, mensal, valor do plano) e devolve a fatura; repetir não gera outra", async () => {
    const t = await montar();
    const r = await t.post();
    expect(r.status).toBe(200);
    const { faturaUrl } = (await r.json()) as { faturaUrl: string };
    expect(faturaUrl).toMatch(/^https:\/\/sandbox\.asaas\.com\//);
    const cliente = [...t.falso.clientes.values()][0]!;
    expect(Object.keys(cliente).sort()).toEqual(["cpfCnpj", "email", "externalReference", "id", "name"]); // sem telefone nem endereço
    expect(cliente).toMatchObject({ cpfCnpj: "12345678909", externalReference: t.conta });
    expect(t.falso.assinaturaDe(t.conta)).toMatchObject({ billingType: "CREDIT_CARD", cycle: "MONTHLY", value: 250, nextDueDate: t.hoje, customer: cliente.id });

    const de_novo = (await (await t.post()).json()) as { faturaUrl: string };
    expect(de_novo.faturaUrl).toBe(faturaUrl);
    expect(t.falso.assinaturas.size).toBe(1);
    expect(t.falso.clientes.size).toBe(1);
    expect(await linha("select status_assinatura as s, asaas_subscription_id is not null as sub from contas where id = $1", [t.conta])).toEqual({ s: "pendente", sub: true });
  });

  test("quem sai de cortesia paga a primeira no dia seguinte ao fim dela", async () => {
    const t = await montar();
    await poolOwner.query("update contas set ativa_ate = hoje_br() + 10 where id = $1", [t.conta]);
    await t.post();
    expect(t.falso.assinaturaDe(t.conta).nextDueDate).toBe(somarDias(t.hoje, 11));
  });

  test("commit que falhou não duplica: acha o cliente e a assinatura pela referência", async () => {
    const t = await montar();
    await t.post();
    await poolOwner.query("update contas set asaas_customer_id = null, asaas_subscription_id = null where id = $1", [t.conta]);
    expect((await t.post()).status).toBe(200);
    expect(t.falso.assinaturas.size).toBe(1);
    expect(t.falso.clientes.size).toBe(1);
  });

  test("só o gestor da conta: funcionária e gestor de outra conta recebem 404", async () => {
    const t = await montar();
    expect((await t.post("", undefined, t.f)).status).toBe(404);
    expect((await t.post("", undefined, t.outro)).status).toBe(404);
    expect((await t.req(t.url(), { cookie: t.f })).status).toBe(404);
    expect(t.falso.chamadas).toHaveLength(0);
  });

  test("pagar exige a forma: cartão ou Pix, nunca boleto (D-44)", async () => {
    const t = await montar();
    for (const body of [{}, { forma: "boleto" }, { forma: "pix", extra: 1 }]) {
      const r = await t.req(t.url(), { method: "POST", body, cookie: t.g });
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    expect(t.falso.chamadas).toHaveLength(0);
  });

  test("a assinatura nasce com a forma escolhida; escolher de novo troca a forma da assinatura e da fatura em aberto", async () => {
    const t = await montar();
    expect((await t.post("", { forma: "pix" })).status).toBe(200);
    const sub = t.falso.assinaturaDe(t.conta);
    expect(sub.billingType).toBe("PIX");
    const [aberta] = t.falso.faturasDe(sub.id);
    expect(aberta!.billingType).toBe("PIX");
    expect((await t.post("", { forma: "cartao" })).status).toBe(200);
    expect(sub.billingType).toBe("CREDIT_CARD");
    expect(aberta!.billingType).toBe("CREDIT_CARD");
    expect(t.falso.faturasDe(sub.id)).toHaveLength(1); // nada duplicado
  });

  test("gestor com termos antigos não paga: 409 termos_pendentes, sem chamar o Asaas", async () => {
    const t = await montar();
    await poolOwner.query(`update "user" set "termosVersao" = 'v1' where id = $1`, [t.gId]);
    const r = await t.post();
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ erro: "termos_pendentes" });
    expect(t.falso.chamadas).toHaveLength(0);
  });

  test("API de produção cobra; host desconhecido recusa com 503 asaas_nao_configurado", async () => {
    const t = await montar({ ASAAS_API_URL: "https://api.asaas.com/v3" });
    expect((await t.post()).status).toBe(200);
    expect(t.falso.chamadas.some((c) => c.metodo === "POST" && c.caminho.startsWith("/subscriptions"))).toBe(true);
    const u = await montar({ ASAAS_API_URL: "https://outro.exemplo.com/v3" });
    expect((await u.post()).status).toBe(503);
    expect(u.falso.chamadas).toHaveLength(0);
  });

  test("Asaas fora: 502 e nada gravado", async () => {
    const t = await montar();
    t.falso.falhas.push({ padrao: /^POST \/subscriptions$/, status: 500 });
    expect((await t.post()).status).toBe(502);
    expect(await linha("select asaas_subscription_id as s from contas where id = $1", [t.conta])).toEqual({ s: null });
  });
});

describe("webhook (G-04)", () => {
  test("sem token ou com token errado: 401 e nada gravado", async () => {
    const t = await montar();
    await t.post();
    const f = t.falso.faturasDe(t.falso.assinaturaDe(t.conta).id)[0]!;
    t.falso.pagar(f, t.hoje);
    expect((await webhook(t, evento("PAYMENT_RECEIVED", f), null)).status).toBe(401);
    expect((await webhook(t, evento("PAYMENT_RECEIVED", f), "token-errado")).status).toBe(401);
    expect((await linha<{ n: number }>("select count(*)::int as n from eventos_asaas")).n).toBe(0);
    expect((await situacao(t.conta)).s).toBe("pendente");
  });

  test("pagamento confirmado na API ativa a conta; o mesmo evento duas vezes muda uma vez só", async () => {
    const t = await montar();
    await t.post();
    const f = t.falso.faturasDe(t.falso.assinaturaDe(t.conta).id)[0]!;
    t.falso.pagar(f, t.hoje);
    const ev = evento("PAYMENT_RECEIVED", f);
    expect((await webhook(t, ev)).status).toBe(200);
    expect((await situacao(t.conta)).s).toBe("ativa");
    const chamadas = t.falso.chamadas.length;
    expect((await webhook(t, ev)).status).toBe(200);
    expect(t.falso.chamadas.length).toBe(chamadas); // repetido nem relê o Asaas
    expect(await linha("select count(*)::int as n, min(resultado) as r, min(status) as s, min(valor_centavos)::int as v from eventos_asaas")).toEqual({ n: 1, r: "aplicado", s: "RECEIVED", v: 25000 });
    expect((await t.req("/api/eu", { cookie: t.g }).then((r) => r.json()) as { escritorios: { ativa: boolean }[] }).escritorios[0]!.ativa).toBe(true);
  });

  test("não confia no corpo: evento de pagamento com a fatura ainda pendente na API não ativa", async () => {
    const t = await montar();
    await t.post();
    const f = t.falso.faturasDe(t.falso.assinaturaDe(t.conta).id)[0]!;
    expect((await webhook(t, evento("PAYMENT_CONFIRMED", f))).status).toBe(200);
    expect((await situacao(t.conta)).s).toBe("pendente");
  });

  test("fora de ordem: OVERDUE que chega depois do pagamento não suspende", async () => {
    const t = await montar();
    const { f } = await assinadaEPaga(t);
    expect((await webhook(t, evento("PAYMENT_OVERDUE", f))).status).toBe(200);
    expect((await situacao(t.conta)).s).toBe("ativa");
  });

  test("releitura divergente (assinatura de outra conta ou de outro cliente): nada muda", async () => {
    const t = await montar();
    await t.post();
    const sub = t.falso.assinaturaDe(t.conta);
    const f = t.falso.faturasDe(sub.id)[0]!;
    t.falso.pagar(f, t.hoje);
    sub.externalReference = "00000000-0000-0000-0000-000000000000";
    expect((await webhook(t, evento("PAYMENT_RECEIVED", f))).status).toBe(200);
    expect((await situacao(t.conta)).s).toBe("pendente");
    expect(await linha("select resultado as r from eventos_asaas")).toEqual({ r: "divergente" });
    sub.externalReference = t.conta;
    sub.customer = "cus_outro";
    await webhook(t, evento("PAYMENT_RECEIVED", f));
    expect((await situacao(t.conta)).s).toBe("pendente");
  });

  test("assinatura que nenhuma conta tem: 200, gravado como sem_conta; evento sem interesse é ignorado", async () => {
    const t = await montar();
    expect((await webhook(t, { id: "evt_x", event: "PAYMENT_RECEIVED", payment: { id: "pay_x", subscription: "sub_x" } })).status).toBe(200);
    expect((await webhook(t, { id: "evt_y", event: "PAYMENT_CREATED", payment: { id: "pay_y", subscription: "sub_x" }, extra: { novo: 1 } })).status).toBe(200);
    expect((await poolOwner.query("select id, resultado from eventos_asaas order by id")).rows).toEqual([
      { id: "evt_x", resultado: "sem_conta" },
      { id: "evt_y", resultado: "ignorado" },
    ]);
  });

  test("Asaas fora: 500, o evento não fica gravado e o reenvio processa", async () => {
    const t = await montar();
    await t.post();
    const f = t.falso.faturasDe(t.falso.assinaturaDe(t.conta).id)[0]!;
    t.falso.pagar(f, t.hoje);
    const ev = evento("PAYMENT_RECEIVED", f);
    t.falso.falhas.push({ padrao: /^GET \/subscriptions\//, status: 503 });
    expect((await webhook(t, ev)).status).toBe(500);
    expect((await linha<{ n: number }>("select count(*)::int as n from eventos_asaas")).n).toBe(0);
    t.falso.falhas.length = 0;
    expect((await webhook(t, ev)).status).toBe(200);
    expect((await situacao(t.conta)).s).toBe("ativa");
  });

  test("pagamento abaixo do menor plano não ativa", async () => {
    const t = await montar();
    await t.post();
    const f = t.falso.faturasDe(t.falso.assinaturaDe(t.conta).id)[0]!;
    t.falso.pagar(f, t.hoje);
    f.value = 5;
    await webhook(t, evento("PAYMENT_RECEIVED", f));
    expect((await situacao(t.conta)).s).toBe("pendente");
  });

  test("assinatura removida no Asaas: cancelada", async () => {
    const t = await montar();
    const { sub } = await assinadaEPaga(t);
    sub.deleted = true;
    await webhook(t, { id: "evt_del", event: "SUBSCRIPTION_DELETED", subscription: { id: sub.id } });
    expect((await situacao(t.conta)).s).toBe("cancelada");
  });
});

describe("\"Já paguei\" (§3.5)", () => {
  test("relê o Asaas e devolve o status; de novo em menos de 30 s: 429 aguarde", async () => {
    const t = await montar();
    await t.post();
    t.falso.pagar(t.falso.faturasDe(t.falso.assinaturaDe(t.conta).id)[0]!, t.hoje);
    const r = await t.post("/conferir");
    expect(await r.json()).toEqual({ status: "ativa" });
    const chamadas = t.falso.chamadas.length;
    const r2 = await t.post("/conferir");
    expect(r2.status).toBe(429);
    const corpo = (await r2.json()) as { erro: string; tentarEm: string };
    expect(corpo.erro).toBe("aguarde");
    expect(new Date(corpo.tentarEm).getTime()).toBeGreaterThan(Date.now());
    expect(t.falso.chamadas.length).toBe(chamadas);
    await poolOwner.query("update contas set ultima_conferencia_em = now() - interval '31 seconds' where id = $1", [t.conta]);
    expect((await t.post("/conferir")).status).toBe(200);
  });

  test("sem assinatura: só devolve o status, sem chamar o Asaas", async () => {
    const t = await montar();
    expect(await (await t.post("/conferir")).json()).toEqual({ status: "pendente" });
    expect(t.falso.chamadas).toHaveLength(0);
  });
});

describe("troca de plano (RF-74, D-30)", () => {
  test("para o Simples: valor novo só nas próximas faturas e funcionária desativada na hora", async () => {
    const t = await montar();
    const { sub } = await assinadaEPaga(t);
    const pendente = t.falso.gerarFatura(sub, somarDias(t.hoje, 30));
    const r = await t.post("/plano", { plano: "simples" });
    expect(await r.json()).toEqual({ plano: "simples", desativados: 1 });
    const put = t.falso.chamadas.find((c) => c.metodo === "PUT")!;
    expect(put.corpo).toEqual({ value: 149 }); // sem updatePendingPayments
    expect(pendente.value).toBe(250);
    expect((await t.req("/api/eu", { cookie: t.f }).then((x) => x.json()) as { escritorios: unknown[] }).escritorios).toHaveLength(0);
    expect(await linha("select plano from contas where id = $1", [t.conta])).toEqual({ plano: "simples" });
  });

  test("mesmo plano: nada a fazer; Asaas recusa: nada muda", async () => {
    const t = await montar();
    await assinadaEPaga(t);
    expect(await (await t.post("/plano", { plano: "com_corretores" })).json()).toEqual({ plano: "com_corretores", desativados: 0 });
    t.falso.falhas.push({ padrao: /^PUT /, status: 400 });
    expect((await t.post("/plano", { plano: "simples" })).status).toBe(502);
    expect(await linha("select plano from contas where id = $1", [t.conta])).toEqual({ plano: "com_corretores" });
    expect((await t.post("/plano", { plano: "ouro" })).status).toBe(400);
  });

  test("sem assinatura (cortesia ou pendente): só o banco", async () => {
    const t = await montar();
    expect(await (await t.post("/plano", { plano: "simples" })).json()).toEqual({ plano: "simples", desativados: 1 });
    expect(t.falso.chamadas).toHaveLength(0);
  });
});

describe("cancelar e voltar a assinar (H3)", () => {
  test("cancelar: INACTIVE, fatura seguinte apagada, acesso até o fim do período pago; retomar desfaz sem cobrança nova", async () => {
    const t = await montar();
    const { sub, f } = await assinadaEPaga(t);
    const fim = fimPeriodoPago([f])!;
    const seguinte = t.falso.gerarFatura(sub, somarDias(fim, 1));

    const r = await t.post("/cancelar", { motivo: "preco" });
    expect(await r.json()).toEqual({ acessoAte: fim });
    expect(sub.status).toBe("INACTIVE");
    expect(seguinte.deleted).toBe(true);
    expect(await linha("select status_assinatura as s, acesso_ate::text as a, conta_ativa(id) as ok from contas where id = $1", [t.conta])).toEqual({ s: "ativa", a: fim, ok: true });
    const eu = (await t.req("/api/eu", { cookie: t.g }).then((x) => x.json())) as { escritorios: { cancelamentoAgendado: boolean; acessoAte: string }[] };
    expect(eu.escritorios[0]).toMatchObject({ cancelamentoAgendado: true, acessoAte: fim });
    expect((await t.post("/cancelar", {})).status).toBe(200); // repetido
    expect((await t.post("/cancelar", { motivo: "texto livre" })).status).toBe(400);

    const v = await t.post("/retomar");
    expect(await v.json()).toEqual({ status: "ativa" });
    expect(sub.status).toBe("ACTIVE");
    expect(sub.nextDueDate).toBe(somarMes(somarDias(fim, 1)));
    expect(seguinte.deleted).toBe(false);
    expect(await linha("select acesso_ate as a, cancelamento_pedido_em as c from contas where id = $1", [t.conta])).toEqual({ a: null, c: null });
    expect((await t.post("/retomar")).status).toBe(409);
  });

  test("cancelar sem nenhuma fatura paga: só leitura desde já", async () => {
    const t = await montar();
    await t.post();
    const r = await t.post("/cancelar", {});
    expect(await r.json()).toEqual({ acessoAte: t.hoje });
    expect(await situacao(t.conta)).toEqual({ s: "cancelada", v: null });
    expect(t.falso.faturasDe(t.falso.assinaturaDe(t.conta).id)).toHaveLength(0);
  });

  test("sem assinatura: 409", async () => {
    const t = await montar();
    expect((await t.post("/cancelar", {})).status).toBe(409);
  });
});

describe("desistir com estorno (CDC art. 49)", () => {
  test("até 7 dias: estorno integral, assinatura removida e só leitura na hora", async () => {
    const t = await montar();
    const { sub, f } = await assinadaEPaga(t);
    const r = await t.post("/desistir");
    expect(await r.json()).toEqual({ estorno: { status: "em_processamento" } });
    expect(t.falso.chamadas.some((c) => c.metodo === "POST" && c.caminho === `/payments/${f.id}/refund`)).toBe(true);
    expect(sub.deleted).toBe(true);
    expect(await linha("select status_assinatura as s, acesso_ate as a, conta_ativa(id) as ok from contas where id = $1", [t.conta])).toEqual({ s: "cancelada", a: null, ok: false });
    const tela = (await t.req(t.url(), { cookie: t.g }).then((x) => x.json())) as { estorno: unknown; podeDesistir: boolean };
    expect(tela).toMatchObject({ estorno: { status: "estornado" }, podeDesistir: false });
  });

  test("avisa os administradores do sistema para autorizar o estorno no Asaas (D-44)", async () => {
    const t = await montar();
    const { f } = await assinadaEPaga(t);
    await poolOwner.query(`update "user" set "adminSistema" = true where id = $1`, [t.gId]);
    try {
      const antes = t.emails.length;
      expect((await t.post("/desistir")).status).toBe(200);
      const aviso = t.emails.slice(antes).find((x) => x.assunto.startsWith("Autorize o estorno"));
      expect(aviso?.para).toBe(await linha<{ e: string }>(`select email as e from "user" where id = $1`, [t.gId]).then((x) => x.e));
      expect(aviso?.texto).toContain(f.id);
      expect(aviso?.texto).toContain("autorização de ação crítica");
    } finally {
      await poolOwner.query(`update "user" set "adminSistema" = false where id = $1`, [t.gId]); // o banco do worker não é zerado entre testes
    }
  });

  test("sem administrador do sistema, nenhum aviso de estorno sai", async () => {
    const t = await montar();
    await assinadaEPaga(t);
    const antes = t.emails.length;
    expect((await t.post("/desistir")).status).toBe(200);
    expect(t.emails.slice(antes).some((x) => x.assunto.startsWith("Autorize o estorno"))).toBe(false);
  });

  test("confirma o pedido por e-mail ao gestor na hora (Decreto 7.962/2013, art. 5º, §4º)", async () => {
    const t = await montar();
    await assinadaEPaga(t);
    const antes = t.emails.length;
    expect((await t.post("/desistir")).status).toBe(200);
    const e = t.emails.slice(antes).find((x) => x.assunto.startsWith("Recebemos o pedido de desistência"));
    expect(e?.texto).toContain("será devolvido integralmente");
    expect(e?.texto).not.toContain("asaas.com/refund");
  });

  test("boleto: devolve o link do Asaas em que o pagador informa a conta", async () => {
    const t = await montar();
    const { f } = await assinadaEPaga(t, { forma: "BOLETO" });
    const r = (await (await t.post("/desistir")).json()) as { estorno: { url: string } };
    expect(r.estorno.url).toBe(`https://www.asaas.com/refund/${f.id}`);
    const confirmacao = t.emails.find((x) => x.assunto.startsWith("Recebemos o pedido de desistência"));
    expect(confirmacao?.texto).toContain(`https://www.asaas.com/refund/${f.id}`); // o e-mail leva o mesmo link
  });

  test("depois de 7 dias: 409 fora_do_prazo e nada muda", async () => {
    const t = await montar();
    const { sub } = await assinadaEPaga(t, { confirmada: somarDias(t.hoje, -8) });
    const r = await t.post("/desistir");
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ erro: "fora_do_prazo" });
    expect(sub.deleted).toBe(false);
    expect(t.emails.some((x) => x.assunto.startsWith("Recebemos o pedido de desistência"))).toBe(false);
  });

  test("Pix sem saldo (400): segue em processamento e a assinatura sai mesmo assim", async () => {
    const t = await montar();
    const { sub, f } = await assinadaEPaga(t);
    t.falso.falhas.push({ padrao: /\/refund$/, status: 400 });
    expect(await (await t.post("/desistir")).json()).toEqual({ estorno: { status: "em_processamento" } });
    expect(f.status).toBe("RECEIVED");
    expect(sub.deleted).toBe(true);
  });
});

describe("tela Assinatura (GET)", () => {
  test("plano, status, documento mascarado, última fatura e prazo de desistência", async () => {
    const t = await montar();
    const { f } = await assinadaEPaga(t);
    const r = await t.req(t.url(), { cookie: t.g });
    expect(await r.json()).toMatchObject({
      plano: "com_corretores",
      status: "ativa",
      valorCentavos: 25000,
      documentoMascarado: "***.***.*89-09",
      ultimaFatura: { vencimento: f.dueDate, valorCentavos: 25000, status: "paga", url: f.invoiceUrl, forma: "pix" },
      primeiroPagamentoEm: t.hoje,
      podeDesistir: true,
      estorno: null,
    });
  });

  test("link de fatura fora do domínio do Asaas não vai para a tela", async () => {
    const t = await montar();
    await t.post();
    t.falso.faturasDe(t.falso.assinaturaDe(t.conta).id)[0]!.invoiceUrl = "https://asaas.com.golpe.example/x";
    expect(((await t.req(t.url(), { cookie: t.g }).then((x) => x.json())) as { ultimaFatura: unknown }).ultimaFatura).toBeNull();
  });
});

describe("conta_somente_leitura (A-10, RF-73)", () => {
  test("suspensa: escrita recusada com o status; desativar acesso e as rotas da assinatura seguem", async () => {
    const t = await montar();
    await poolOwner.query("update contas set status_assinatura = 'suspensa', vencimento_em_aberto = hoje_br() - 10 where id = $1", [t.conta]);
    const r = await t.req(`/api/contas/${t.conta}/clientes`, { body: { nome: "Novo" }, cookie: t.g });
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ erro: "conta_somente_leitura", status: "suspensa" });
    expect((await t.req(`/api/contas/${t.conta}/corretores`, { body: { nome: "K" }, cookie: t.f })).status).toBe(403);
    expect((await t.post("/conferir")).status).toBe(200);
    const equipe = (await t.req(`/api/contas/${t.conta}/equipe`, { cookie: t.g }).then((x) => x.json())) as { membros: { id: string; perfil: string }[] };
    const func = equipe.membros.find((m) => m.perfil === "funcionaria")!;
    expect((await t.req(`/api/contas/${t.conta}/membros/${func.id}/desativar`, { method: "POST", cookie: t.g })).status).toBe(200);
  });

  test("quem não é da conta não descobre o status (segue para a rota e recebe 404)", async () => {
    const t = await montar();
    const r = await t.req(`/api/contas/${t.conta}/clientes`, { body: { nome: "Novo" }, cookie: t.outro });
    expect(r.status).not.toBe(200);
    expect(await r.json()).not.toHaveProperty("status");
  });

  test("conta ativa grava normalmente", async () => {
    const t = await montar();
    await assinadaEPaga(t);
    expect((await t.req(`/api/contas/${t.conta}/clientes`, { body: { nome: "Novo" }, cookie: t.g })).status).toBe(201);
  });
});
