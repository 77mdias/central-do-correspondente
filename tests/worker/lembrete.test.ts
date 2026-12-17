import type { Email } from "../../worker/email";
import type { InscricaoPush, MensagemPush, ResultadoPush } from "../../worker/push";
import { rotinaLembrete } from "../../worker/rotinas/lembrete";
import { type Cenario, criarCenario, poolOwner, poolSystem } from "../db/ajudantes";

// Lembrete diário (RF-35, H5, D-45): só contas que gravam, só gestor e funcionária, só a quantidade e o link.

let s: Cenario;
beforeEach(async () => {
  s = await criarCenario();
});

function dubles(resultado: ResultadoPush = "enviado") {
  const emails: Email[] = [];
  const pushes: { inscricao: InscricaoPush; mensagem: MensagemPush }[] = [];
  const rodar = () =>
    rotinaLembrete({
      pool: poolSystem,
      enviar: async (e) => void emails.push(e),
      enviarPush: async (inscricao, mensagem) => {
        pushes.push({ inscricao, mensagem });
        return resultado;
      },
      appUrl: "http://localhost:3102/",
    });
  return { emails, pushes, rodar };
}

const inscrever = (usuario: string, endpoint = `https://push.exemplo.com/${usuario}`) =>
  poolSystem.query("insert into push_inscricoes (usuario_id, endpoint, chaves) values ($1, $2, $3)", [usuario, endpoint, { p256dh: "p", auth: "a" }]);
const para = (emails: Email[]) => emails.map((e) => e.para).sort();

test("conta ativa: e-mail a gestor e funcionária (nunca corretor), push nos aparelhos inscritos, só quantidade e link", async () => {
  await inscrever(s.gA);
  const d = dubles();
  const r = await d.rodar();
  // contaA: 3 clientes sem documentos e cobrança de hoje; contaB: 1; contaSimples: nenhum cliente
  expect(para(d.emails)).toEqual(["fa@a.com", "ga@a.com", "gb@b.com"]);
  const ga = d.emails.find((e) => e.para === "ga@a.com")!;
  expect(ga.assunto).toBe("3 cobranças para hoje");
  expect(ga.texto).toContain(`http://localhost:3102/e/${s.contaA}/cobrar?origem=email`);
  expect(ga.texto).toContain(`/e/${s.contaA}/avisos`);
  expect(d.emails.find((e) => e.para === "gb@b.com")!.assunto).toBe("1 cobrança para hoje");
  for (const e of d.emails) expect(e.texto).not.toMatch(/Cliente|123\.456|R\$/); // nada de nome, CPF ou valor
  expect(d.pushes).toEqual([
    {
      inscricao: { endpoint: `https://push.exemplo.com/${s.gA}`, keys: { p256dh: "p", auth: "a" } },
      // o tópico é um hash do escritório: identifica sem mandar o id em claro ao serviço de push
      mensagem: { titulo: "3 cobranças para hoje", corpo: "Toque para abrir Cobrar hoje.", url: `/e/${s.contaA}/cobrar?origem=push`, tag: expect.stringMatching(/^[0-9a-f]{32}$/) },
    },
  ]);
  expect(r).toMatchObject({ contas: 3, comCobranca: 2, push: 1, emails: 3, expiradas: 0, falhas: 0 });
  const eventos = await poolOwner.query("select props->>'canal' as canal, perfil::text from eventos_produto where nome = 'lembrete_enviado' order by 1, 2");
  expect(eventos.rows).toEqual([
    { canal: "email", perfil: "funcionaria" },
    { canal: "email", perfil: "gestor" },
    { canal: "email", perfil: "gestor" },
    { canal: "push", perfil: "gestor" },
  ]);
});

test("rodar de novo no mesmo dia não repete nada", async () => {
  const d = dubles();
  await d.rodar();
  const antes = d.emails.length;
  expect((await d.rodar()).contas).toBe(0);
  expect(d.emails).toHaveLength(antes);
});

test("conta suspensa, pendente ou cancelada não recebe (GPM); a cortesia em vigor recebe", async () => {
  await poolOwner.query("update contas set status_assinatura = 'suspensa' where id = $1", [s.contaB]);
  await poolOwner.query("update contas set status_assinatura = 'pendente' where id = $1", [s.contaA]);
  const d = dubles();
  await d.rodar();
  expect(d.emails).toEqual([]);
  await poolOwner.query("update contas set ultimo_lembrete_em = null, ativa_ate = hoje_br() + 5 where id = $1", [s.contaA]);
  await d.rodar();
  expect(para(d.emails)).toEqual(["fa@a.com", "ga@a.com"]);
});

test("e-mail desligado pelo membro não sai; o push continua", async () => {
  await poolOwner.query("update membros set lembrete_email = false where conta_id = $1 and usuario_id = $2", [s.contaA, s.gA]);
  await inscrever(s.gA);
  const d = dubles();
  await d.rodar();
  expect(para(d.emails)).toEqual(["fa@a.com", "gb@b.com"]);
  expect(d.pushes).toHaveLength(1);
});

test("push que falha não impede o e-mail, e a telemetria do push conta pessoas, não aparelhos", async () => {
  await inscrever(s.gA, "https://push.exemplo.com/a1");
  await inscrever(s.gA, "https://push.exemplo.com/a2");
  const falha = dubles("falhou");
  const r = await falha.rodar();
  expect(r.falhas).toBe(2);
  expect(para(falha.emails)).toContain("ga@a.com");
  await poolOwner.query("update contas set ultimo_lembrete_em = null");
  await poolOwner.query("delete from eventos_produto");
  await dubles().rodar();
  const push = await poolOwner.query("select count(*)::int as n from eventos_produto where nome = 'lembrete_enviado' and props->>'canal' = 'push'");
  expect(push.rows[0]).toEqual({ n: 1 }); // 2 aparelhos da gestora, 1 evento
});

test("inscrição expirada (404/410) é apagada", async () => {
  await inscrever(s.gA);
  const d = dubles("expirada");
  expect((await d.rodar()).expiradas).toBe(1);
  expect((await poolOwner.query("select count(*)::int as n from push_inscricoes")).rows[0]).toEqual({ n: 0 });
});

test("a contagem segue a tela Cobrar hoje: processo concluído, documentos completos ou cobrança futura não contam", async () => {
  await poolOwner.query("update clientes set etapa = 'concluido' where id = $1", [s.cliente1A]);
  await poolOwner.query("update clientes set proxima_cobranca = hoje_br() + 3 where id = $1", [s.cliente2A]);
  await poolOwner.query("update clientes set proxima_cobranca = hoje_br() - 4 where id = $1", [s.clienteDiretoA]); // atrasada conta
  await poolOwner.query("update clientes set etapa = 'cadastro' where id = $1", [s.cliente1B]);
  await poolOwner.query(
    `insert into documentos (conta_id, cliente_id, tipo, recebido_em) select $1, $2, codigo, hoje_br() from tipos_documento`,
    [s.contaB, s.cliente1B],
  );
  const d = dubles();
  await d.rodar();
  expect(d.emails.find((e) => e.para === "ga@a.com")!.assunto).toBe("1 cobrança para hoje");
  expect(d.emails.some((e) => e.para === "gb@b.com")).toBe(false); // todos os documentos recebidos
});
