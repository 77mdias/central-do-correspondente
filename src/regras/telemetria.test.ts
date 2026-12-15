import { esquemaEventosAnonimos, esquemaEventosConta, eventoAnonimo, eventoDaConta, propsServidor, separarEventos } from "./telemetria";

const ev = (nome: string, props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ nome, origem: "web", props, ...extra });
const valido = (e: unknown) => eventoDaConta.safeParse(e).success;
const SESSAO = "0b6b6f7e-8f0e-4c55-9a8e-6d1e2f3a4b5c";

test("evento de tela do catálogo, com as props dele, passa", () => {
  for (const e of [ev("faixa_conta_exibida", { tela: "cobrar_hoje" }), ev("assinatura_tela_aberta"), ev("relatorio_exportado", { formato: "pdf", periodo_dias: 30 })]) {
    expect(valido(e)).toBe(true);
  }
  expect(valido(ev("cancelar_dialogo_aberto", {}, { origem: "pwa" }))).toBe(true);
});

test("recusa nome fora do catálogo e evento de servidor vindo do navegador", () => {
  expect(valido(ev("qualquer_coisa"))).toBe(false);
  expect(valido(ev("assinatura_ativada", { plano: "simples", forma: "pix", segundos_desde_cadastro: 1, ativada_sem_dev: true }))).toBe(false);
});

test("Zod estrito: chave a mais no evento, nas props ou no envelope recusa", () => {
  expect(valido(ev("assinatura_tela_aberta", { email: "a@b.com" }))).toBe(false);
  expect(valido(ev("fatura_aberta", { motivo: "primeira", valor: 99 }))).toBe(false);
  expect(valido(ev("assinatura_tela_aberta", {}, { conta_id: SESSAO }))).toBe(false);
  expect(valido({ nome: "assinatura_tela_aberta", props: {} })).toBe(false); // origem obrigatória
  expect(esquemaEventosConta.safeParse({ eventos: [ev("assinatura_tela_aberta")], perfil: "gestor" }).success).toBe(false);
});

test("sem texto livre: tela não aceita dígitos, @ nem espaço; campo do cadastro é só o nome do campo", () => {
  for (const tela of ["123.456.789-09", "a@b.com", "cobrar hoje", "x".repeat(41)]) expect(valido(ev("faixa_conta_exibida", { tela }))).toBe(false);
  expect(eventoAnonimo.safeParse(ev("cadastro_erro_validacao", { campo: "documento" })).success).toBe(true);
  expect(eventoAnonimo.safeParse(ev("cadastro_erro_validacao", { campo: "123.456.789-09" })).success).toBe(false);
});

test("envelope: lote de 1 a 20 itens; acima disso o lote inteiro é recusado", () => {
  const lote = (n: number) => esquemaEventosConta.safeParse({ eventos: Array.from({ length: n }, () => ev("assinatura_tela_aberta")) }).success;
  expect([lote(0), lote(1), lote(20), lote(21)]).toEqual([false, true, true, false]);
});

test("separarEventos: grava os válidos e conta os descartados", () => {
  const r = separarEventos([ev("assinatura_tela_aberta"), ev("qualquer_coisa"), ev("fatura_aberta", { motivo: "x" }), "lixo", ev("push_resposta", { resultado: "ativado" })], eventoDaConta);
  expect(r.validos.map((e) => e.nome)).toEqual(["assinatura_tela_aberta", "push_resposta"]);
  expect(r.descartados).toBe(3);
});

test("anônimo: só os eventos do visitante e sempre com sessaoAnonimaId", () => {
  expect(eventoAnonimo.safeParse(ev("venda_assinar_clicado", { plano: "com_corretores" })).success).toBe(true);
  expect(eventoAnonimo.safeParse(ev("assinatura_tela_aberta")).success).toBe(false);
  const env = (x: Record<string, unknown>) => esquemaEventosAnonimos.safeParse({ eventos: [ev("venda_assinar_clicado", { plano: "simples" })], ...x }).success;
  expect([env({ sessaoAnonimaId: SESSAO }), env({}), env({ sessaoAnonimaId: "abc" })]).toEqual([true, false, false]);
  // sessaoAnonimaId só na rota anônima
  expect(esquemaEventosConta.safeParse({ sessaoAnonimaId: SESSAO, eventos: [ev("assinatura_tela_aberta")] }).success).toBe(false);
});

test("props de servidor fora do catálogo viram null (o Worker não grava)", () => {
  expect(propsServidor("plano_trocado", { de: "simples", para: "com_corretores", acessos_desativados: 0 })).toEqual({ de: "simples", para: "com_corretores", acessos_desativados: 0 });
  expect(propsServidor("asaas_erro", { operacao: "criar cliente 123", codigo_http: 500 })).toBeNull();
  expect(propsServidor("conta_dia_ativo", { extra: 1 } as never)).toBeNull();
});

test("exportação dos dados (T-24, T-25): só no servidor e só com as props do catálogo", () => {
  expect(valido(ev("dados_escritorio_exportados"))).toBe(false); // o navegador não grava
  expect(valido(ev("dados_escritorio_erro", { etapa: "leitura" }))).toBe(false);
  expect(propsServidor("dados_escritorio_exportados", {})).toEqual({});
  expect(propsServidor("dados_escritorio_exportados", { clientes: 3 } as never)).toBeNull();
  expect(propsServidor("dados_escritorio_erro", { etapa: "auditoria" })).toEqual({ etapa: "auditoria" });
  expect(propsServidor("dados_escritorio_erro", { etapa: "leitura", cpf: "52998224725" } as never)).toBeNull();
  // etapa não carrega dado de cliente: sem dígitos, @, espaço ou ponto
  for (const etapa of ["529.982.247-25", "joao@x.com", "João Silva", "11987654321"]) expect(propsServidor("dados_escritorio_erro", { etapa })).toBeNull();
});
