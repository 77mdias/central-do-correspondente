import { esquemaEventosAnonimos, esquemaEventosConta, propsServidor } from "./telemetria";

const ev = (nome: string, props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ nome, origem: "web", props, ...extra });
const conta = (...eventos: unknown[]) => esquemaEventosConta.safeParse({ eventos });
const SESSAO = "0b6b6f7e-8f0e-4c55-9a8e-6d1e2f3a4b5c";

test("evento de tela do catálogo, com as props dele, passa", () => {
  expect(conta(ev("faixa_conta_exibida", { tela: "cobrar_hoje" }), ev("assinatura_tela_aberta"), ev("relatorio_exportado", { formato: "pdf", periodo_dias: 30 })).success).toBe(true);
  expect(conta(ev("cancelar_dialogo_aberto", {}, { origem: "pwa" })).success).toBe(true);
});

test("recusa nome fora do catálogo e evento de servidor vindo do navegador", () => {
  expect(conta(ev("qualquer_coisa")).success).toBe(false);
  expect(conta(ev("assinatura_ativada", { plano: "simples", forma: "pix", segundos_desde_cadastro: 1, ativada_sem_dev: true })).success).toBe(false);
});

test("Zod estrito: chave a mais no evento ou nas props recusa", () => {
  expect(conta(ev("assinatura_tela_aberta", { email: "a@b.com" })).success).toBe(false);
  expect(conta(ev("fatura_aberta", { motivo: "primeira", valor: 99 })).success).toBe(false);
  expect(conta(ev("assinatura_tela_aberta", {}, { conta_id: SESSAO })).success).toBe(false);
  expect(esquemaEventosConta.safeParse({ eventos: [ev("assinatura_tela_aberta")], perfil: "gestor" }).success).toBe(false);
});

test("sem texto livre: tela não aceita dígitos, @ nem espaço; campo do cadastro é só o nome do campo", () => {
  for (const tela of ["123.456.789-09", "a@b.com", "cobrar hoje", "x".repeat(41)]) expect(conta(ev("faixa_conta_exibida", { tela })).success).toBe(false);
  expect(esquemaEventosAnonimos.safeParse({ sessaoAnonimaId: SESSAO, eventos: [ev("cadastro_erro_validacao", { campo: "documento" })] }).success).toBe(true);
  expect(esquemaEventosAnonimos.safeParse({ sessaoAnonimaId: SESSAO, eventos: [ev("cadastro_erro_validacao", { campo: "123.456.789-09" })] }).success).toBe(false);
});

test("lote de 1 a 20 eventos; origem obrigatória", () => {
  expect(conta().success).toBe(false);
  expect(conta(...Array.from({ length: 20 }, () => ev("assinatura_tela_aberta"))).success).toBe(true);
  expect(conta(...Array.from({ length: 21 }, () => ev("assinatura_tela_aberta"))).success).toBe(false);
  expect(conta({ nome: "assinatura_tela_aberta", props: {} }).success).toBe(false);
});

test("anônimo: só os eventos do visitante e sempre com sessaoAnonimaId", () => {
  const anon = (eventos: unknown[], extra = {}) => esquemaEventosAnonimos.safeParse({ sessaoAnonimaId: SESSAO, eventos, ...extra }).success;
  expect(anon([ev("venda_assinar_clicado", { plano: "com_corretores" })])).toBe(true);
  expect(anon([ev("assinatura_tela_aberta")])).toBe(false);
  expect(esquemaEventosAnonimos.safeParse({ eventos: [ev("venda_assinar_clicado", { plano: "simples" })] }).success).toBe(false);
  expect(esquemaEventosAnonimos.safeParse({ sessaoAnonimaId: "abc", eventos: [ev("venda_assinar_clicado", { plano: "simples" })] }).success).toBe(false);
  // sessaoAnonimaId só na rota anônima
  expect(esquemaEventosConta.safeParse({ sessaoAnonimaId: SESSAO, eventos: [ev("assinatura_tela_aberta")] }).success).toBe(false);
});

test("props de servidor fora do catálogo viram null (o Worker não grava)", () => {
  expect(propsServidor("plano_trocado", { de: "simples", para: "com_corretores", acessos_desativados: 0 })).toEqual({ de: "simples", para: "com_corretores", acessos_desativados: 0 });
  expect(propsServidor("asaas_erro", { operacao: "criar cliente 123", codigo_http: 500 })).toBeNull();
  expect(propsServidor("conta_dia_ativo", { extra: 1 } as never)).toBeNull();
});
