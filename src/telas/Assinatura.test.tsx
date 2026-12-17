import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { api, ErroApi, recusasModoLeitura } from "@/api";
import { LinhaFornecedor, ResumoContrato } from "@/componentes/ResumoContrato";
import { textoRecusa } from "@/componentes/RecusaModoLeitura";
import { chaves } from "@/consultas";
import { type Assinatura, chaveAssinatura, type EscritorioConta } from "@/consultas-assinatura";
import { ConteudoAssinatura, DialogoCancelar, DialogoTrocarPlano, erroPagamento } from "./Assinatura";

// Em Node, sem DOM: os estados são conferidos no HTML renderizado com os dados já no cache (cliques e foco em Assinatura.dialogos.test.tsx).

const URL_FATURA = "https://www.asaas.com/i/abc";
const base: Assinatura = {
  plano: "com_corretores",
  status: "ativa",
  valorCentavos: 14900,
  documentoMascarado: "***.***.789-09",
  proximoVencimento: "2027-01-05",
  ultimaFatura: { vencimento: "2026-12-05", valorCentavos: 14900, status: "paga", url: URL_FATURA, forma: "cartao" },
  canceladaEm: null,
  acessoAte: null,
  primeiroPagamentoEm: "2026-12-05",
  podeDesistir: false,
  estorno: null,
};
const escritorio: EscritorioConta = { contaId: "c1", nomeEscritorio: "Silva", perfil: "gestor", plano: "com_corretores", statusAssinatura: "ativa", ativa: true, ativaAte: null, faturaVencidaEm: null, acessoAte: null, cancelamentoAgendado: false, exclusaoEm: null };

function html(no: ReactNode, a: Assinatura = base, extra?: (q: QueryClient) => void) {
  const q = new QueryClient();
  q.setQueryData(chaveAssinatura("c1"), a);
  q.setQueryData(chaves.eu, { usuario: { id: "u", nome: "Ana", email: "a@x.com" }, escritorios: [escritorio], termosPendentes: false });
  extra?.(q);
  // o Intl separa "R$" do valor com espaço não separável
  return renderToStaticMarkup(
    <QueryClientProvider client={q}>
      <MemoryRouter>{no}</MemoryRouter>
    </QueryClientProvider>,
  ).replace(/\u00a0/g, " ");
}
const tela = (a: Partial<Assinatura>, e: Partial<EscritorioConta> = {}) => html(<ConteudoAssinatura escritorio={{ ...escritorio, ...e }} />, { ...base, ...a });

test("o fornecedor (P-10) aparece no resumo do contrato e na linha de rodapé", () => {
  const resumo = html(<ResumoContrato plano="simples" />);
  expect(resumo).toContain("Resumo do contrato");
  expect(resumo).toContain("R$ 149,00 por mês (Simples)");
  expect(resumo).toContain("Fornecedor:");
  expect(resumo).toContain("61.750.284 WILLIAM HENRIQUE MOREIRA DIAS, CNPJ 61.750.284/0001-28");
  expect(resumo).toContain("versão 2026-12-v3");
  const linha = html(<LinhaFornecedor />);
  expect(linha).toContain("Vendido por 61.750.284 WILLIAM HENRIQUE MOREIRA DIAS");
  expect(linha).toContain("Termos de uso");
});

test("A. aguardando pagamento: resumo, botão de pagar e passo atual", () => {
  const h = tela({ status: "pendente", ultimaFatura: null, proximoVencimento: null }, { statusAssinatura: "pendente", ativa: false });
  expect(h).toContain("Falta pouco: pague a assinatura para liberar o escritório");
  expect(h).toContain("Resumo do contrato");
  expect(h).toContain("Pagar R$ 149,00");
  expect(h).toContain("Já paguei");
  expect(h).toContain('aria-current="step"');
});

test("erro ao pagar: termos pendentes têm texto próprio; o resto, o do Asaas", () => {
  expect(erroPagamento(new ErroApi(409, "termos_pendentes"))).toBe("Os termos foram atualizados. Aceite a nova versão para continuar.");
  expect(erroPagamento(new ErroApi(502, "asaas_indisponivel"))).toMatch(/sistema de pagamento/);
  expect(erroPagamento(new Error("rede"))).toMatch(/sistema de pagamento/);
});

test("A. a escolha começa na forma da fatura em aberto (quem escolheu Pix não volta para cartão sem ver)", () => {
  const ultima = { vencimento: "2026-12-05", valorCentavos: 14900, status: "em_aberto" as const, url: URL_FATURA };
  const pix = tela({ status: "pendente", proximoVencimento: null, ultimaFatura: { ...ultima, forma: "pix" } }, { statusAssinatura: "pendente", ativa: false });
  expect(pix).toMatch(/checked="" value="pix"/);
  const semForma = tela({ status: "pendente", proximoVencimento: null, ultimaFatura: { ...ultima, forma: null } }, { statusAssinatura: "pendente", ativa: false });
  expect(semForma).toMatch(/checked="" value="cartao"/);
  expect(semForma).not.toMatch(/boleto/i);
});

test("ativa: selo, vencimento, fatura em nova aba, trocar plano e cancelar à vista", () => {
  const h = tela({});
  expect(h).toContain("Próximo vencimento: 05/01/2027");
  expect(h).toMatch(/>Ativa</);
  expect(h).toContain(`href="${URL_FATURA}" target="_blank" rel="noopener noreferrer"`);
  expect(h).toContain("Trocar para o Simples");
  expect(h).toContain("Cancelar assinatura");
  expect(h).toContain("Exportar dados do escritório");
  expect(h).not.toContain("Disponível em breve.");
  expect(h).not.toMatch(/<button[^>]*disabled=""[^>]*>Exportar dados do escritório/);
});

test("desistência possível: cartão com o prazo de 7 dias", () => {
  expect(tela({ podeDesistir: true })).toContain("Até 12/12/2026 você pode desistir e receber de volta os R$ 149,00 pagos.");
  expect(tela({})).not.toContain("Desistir e pedir o reembolso");
});

test("em atraso e suspensa: pagar a fatura; suspensa não troca de plano", () => {
  const vencida = { vencimento: "2026-12-05", valorCentavos: 14900, status: "vencida" as const, url: URL_FATURA, forma: "pix" as const };
  const atraso = tela({ status: "em_atraso", ultimaFatura: vencida });
  expect(atraso).toContain("Venceu em 05/12/2026. Pague até 12/12/2026 para não ficar em modo leitura.");
  expect(atraso).toContain("Pagar fatura");
  const suspensa = tela({ status: "suspensa", ultimaFatura: vencida }, { ativa: false });
  expect(suspensa).toContain("O escritório está em modo leitura desde 13/12/2026. Nada foi apagado.");
  expect(suspensa).toMatch(/<button(?=[^>]*disabled="")(?=[^>]*aria-describedby="plano-dica")[^>]*>Trocar para o Simples/);
  expect(suspensa).toContain("Regularize a fatura para trocar de plano.");
});

test("cortesia, cancelamento agendado, cancelada e desistência", () => {
  const cortesia = tela({ status: "pendente", ultimaFatura: null }, { statusAssinatura: "pendente", ativaAte: "2027-03-31" });
  expect(cortesia).toContain("Cortesia até 31/03/2027.");
  expect(cortesia).not.toContain("Última fatura");
  expect(cortesia).not.toContain("Cancelar assinatura");

  const agendado = tela({ canceladaEm: "2026-12-10T13:00:00Z", acessoAte: "2027-01-04" });
  expect(agendado).toContain("Você cancelou em 10/12/2026. O escritório funciona normalmente até 04/01/2027");
  expect(agendado).toContain("Voltar a assinar");
  expect(agendado).not.toContain("Trocar para o");

  const cancelada = tela({ status: "cancelada", acessoAte: "2026-11-30" }, { ativa: false, exclusaoEm: "2027-02-28" });
  expect(cancelada).toContain("Sua assinatura terminou em 30/11/2026. Os dados continuam aqui, em modo leitura, até 28/02/2027.");

  const boleto = tela({ status: "cancelada", canceladaEm: "2026-12-08T13:00:00Z", estorno: { status: "em_processamento", url: "https://www.asaas.com/e/1" } });
  expect(boleto).toContain("Você desistiu da assinatura em 08/12/2026.");
  expect(boleto).toContain("Informar a conta da devolução");
  expect(boleto).toContain('href="https://www.asaas.com/e/1" target="_blank" rel="noopener noreferrer"');
});

test("cancelar: motivos só por rádio, manter com o foco e o atalho para a desistência", () => {
  const h = html(<DialogoCancelar aberto contaId="c1" a={{ ...base, podeDesistir: true }} aoFechar={() => {}} aoDesistir={() => {}} aoConcluir={() => {}} />);
  expect(h.match(/type="radio"/g)).toHaveLength(6);
  for (const v of ["preco", "nao_usou", "faltou_recurso", "outro_sistema", "outro"]) expect(h).toContain(`value="${v}"`);
  expect(h).toContain("Prefiro não dizer");
  expect(h).not.toContain("<textarea");
  expect(h).toMatch(/data-foco-inicial="true"[^>]*>Manter assinatura/);
  expect(h).toContain("Desistir com reembolso");
  expect(h).toContain("até 04/01/2027, o fim do mês já pago");
});

test("trocar plano: para o Com corretores é simples; para o Simples lista quem perde o acesso", () => {
  const sobe = html(<DialogoTrocarPlano aberto contaId="c1" a={{ ...base, plano: "simples", valorCentavos: 9900 }} aoFechar={() => {}} aoConcluir={() => {}} />);
  expect(sobe).toContain("Mudar para o Com corretores?");
  expect(sobe).toContain("a partir da próxima fatura, em 05/01/2027. A fatura atual não muda.");
  expect(sobe).toContain("Mudar plano");

  const desce = html(<DialogoTrocarPlano aberto contaId="c1" a={base} aoFechar={() => {}} aoConcluir={() => {}} />, base, (q) =>
    q.setQueryData(chaves.equipe("c1"), {
      membros: [{ id: "f", nome: "Ana", email: "a@x.com", perfil: "funcionaria", status: "ativo" }],
      convites: [],
    }),
  );
  expect(desce).toContain("Mudar para o Simples?");
  expect(desce).toContain("Ana (funcionária)");
  expect(desce).toMatch(/data-foco-inicial="true"[^>]*>Cancelar/);
  expect(desce).toContain("Mudar e tirar os acessos");
});

test("recusa por modo leitura: o erro da API avisa a casca, num ponto só", async () => {
  const recebidos: unknown[] = [];
  const ouvir = (ev: Event) => recebidos.push((ev as CustomEvent).detail);
  recusasModoLeitura.addEventListener("recusa", ouvir);
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ erro: "conta_somente_leitura", status: "suspensa" }), { status: 403 })) as typeof fetch;
  try {
    await expect(api("/api/contas/c1/clientes", { body: {} })).rejects.toEqual(new ErroApi(403, "conta_somente_leitura"));
    expect(recebidos).toEqual(["suspensa"]);
  } finally {
    globalThis.fetch = original;
    recusasModoLeitura.removeEventListener("recusa", ouvir);
  }
});

test("texto da recusa: o gestor sabe o porquê; os outros, com quem falar", () => {
  expect(textoRecusa("gestor", "suspensa")).toBe("Não foi possível salvar porque a assinatura está vencida. O que você digitou não foi salvo.");
  expect(textoRecusa("gestor", "pendente")).toContain("aguardando pagamento");
  expect(textoRecusa("funcionaria", "suspensa")).toBe("A conta está em modo leitura. Fale com o gestor do escritório.");
  expect(textoRecusa("corretor", "cancelada")).toBe("A conta está em modo leitura. Fale com o gestor do escritório.");
});
