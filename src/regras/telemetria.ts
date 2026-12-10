import { z } from "zod";
import { esquemaCredenciais, esquemaEscritorio, MOTIVOS_CANCELAMENTO, STATUS_ASSINATURA } from "./esquemas";

// Catálogo de eventos de produto (TELEMETRIA_EVENTOS da fase 4; ARQUITETURA §10, parecer M-9 do Guardião).
// Nenhum dado pessoal nem texto livre: só enums, contagens, durações e ids aleatórios. Cada evento tem um esquema
// estrito (chave desconhecida recusa o evento). `conta_id`, `perfil` e `status_conta` nunca vêm do pedido: o Worker
// os tira da sessão, da participação conferida e da linha da conta.

const plano = z.enum(["simples", "com_corretores"]);
const forma = z.enum(["cartao", "pix", "boleto"]).nullable();
const formato = z.enum(["pdf", "planilha"]);
const segundos = z.int().min(0).max(2_000_000_000);
const dias = z.int().min(-36_600).max(36_600);
/** Nome de tela: só letras minúsculas e "_" (sem dígitos, "@" ou espaço, então não carrega CPF, e-mail nem telefone). */
const tela = z.string().regex(/^[a-z_]{1,40}$/);
/** Campo do formulário de cadastro, nunca o valor. */
const campoCadastro = z.enum([...Object.keys(esquemaCredenciais.shape), ...Object.keys(esquemaEscritorio.shape)] as [string, ...string[]]);
const vazio = z.object({}).strict();
const props = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();

/** Eventos que só o navegador vê: aceitos em `POST /api/eventos` (anônimos) e `POST /api/contas/:contaId/eventos`. */
export const EVENTOS_NAVEGADOR = {
  venda_assinar_clicado: props({ plano }), // T-01
  cadastro_erro_validacao: props({ campo: campoCadastro }), // T-03
  pagamento_passo_exibido: props({ plano }), // T-04
  fatura_aberta: props({ motivo: z.enum(["primeira", "atraso", "reativacao"]) }), // T-05
  ja_paguei_clicado: props({ resultado: z.enum(["confirmado", "pendente"]) }), // T-06
  assinatura_tela_aberta: vazio, // T-10
  faixa_conta_exibida: props({ tela }), // T-11
  push_convite_exibido: props({ tela }), // T-15
  push_resposta: props({ resultado: z.enum(["ativado", "dispensado", "negado"]) }), // T-16
  lembrete_aberto: props({ canal: z.enum(["push", "email"]) }), // T-18
  relatorio_exportado: props({ formato, periodo_dias: z.int().min(1).max(3660) }), // T-19
  relatorio_erro: props({ formato }), // T-20
  cancelar_dialogo_aberto: vazio, // T-21
};

/** Eventos do visitante sem conta (página de venda e cadastro): os únicos aceitos sem sessão. */
export const EVENTOS_ANONIMOS = ["venda_assinar_clicado", "cadastro_erro_validacao"] as const;

/** Eventos que nascem no Worker (dinheiro, status, cadastro): o navegador não consegue gravar nenhum deles. */
export const EVENTOS_SERVIDOR = {
  cadastro_concluido: props({ plano, sessao_anonima_id: z.uuid().optional() }), // T-02
  assinatura_ativada: props({ plano, forma, segundos_desde_cadastro: segundos, ativada_sem_dev: z.boolean() }), // T-07
  plano_trocado: props({ de: plano, para: plano, acessos_desativados: z.int().min(0) }), // T-08
  primeiro_cliente_criado: props({ segundos_desde_ativacao: segundos.nullable() }), // T-09
  // rota é o padrão, com os ids trocados por ":id" (ex.: "POST /api/contas/:id/clientes")
  gravacao_recusada_leitura: props({ rota: z.string().regex(/^(POST|PUT|PATCH|DELETE) \/api\/[a-z_/:-]{1,120}$/), tela: tela.optional() }), // T-12
  asaas_erro: props({ operacao: z.string().regex(/^[a-z_]{1,40}$/), codigo_http: z.int().min(0).max(599) }), // T-13
  cortesia_alterada: props({ acao: z.enum(["definida", "encerrada"]), dias: dias.nullable() }), // T-14
  email_diario_alterado: props({ ligado: z.boolean() }), // T-17
  lembrete_enviado: props({ canal: z.enum(["push", "email"]), qtd_cobrancas: z.int().min(0) }),
  assinatura_cancelada: props({ motivo: z.enum(MOTIVOS_CANCELAMENTO).nullable(), dias_desde_ativacao: dias.nullable() }), // T-22
  desistencia_pedida: props({ dias_desde_pagamento: dias, forma }), // T-23
  dados_escritorio_exportados: vazio, // T-24
  dados_escritorio_erro: props({ etapa: z.string().regex(/^[a-z_]{1,40}$/) }), // T-25
  status_conta_mudou: props({ de: STATUS_ASSINATURA, para: STATUS_ASSINATURA, causa: z.enum(["webhook", "reconciliacao", "cortesia", "admin"]) }),
  conta_dia_ativo: vazio,
};

export type EventoNavegador = keyof typeof EVENTOS_NAVEGADOR;
export type EventoServidor = keyof typeof EVENTOS_SERVIDOR;
export type PropsServidor<E extends EventoServidor> = z.input<(typeof EVENTOS_SERVIDOR)[E]>;

/** Perfis gravados: os da conta, o administrador do sistema (cortesia) e o visitante sem conta. */
export type PerfilEvento = "gestor" | "funcionaria" | "corretor" | "admin_sistema" | "visitante";

export const MAX_EVENTOS_LOTE = 20;
export const MAX_CORPO_EVENTOS_BYTES = 8 * 1024;
export const MAX_PROPS_BYTES = 1024;

/** Um evento do navegador: `nome` do catálogo e `props` validadas pelo esquema dele; `origem` diz se veio do PWA. */
const eventoNavegador = (nomes: readonly EventoNavegador[]) =>
  z
    .object({ nome: z.enum(nomes as [EventoNavegador, ...EventoNavegador[]]), origem: z.enum(["web", "pwa"]), props: z.record(z.string(), z.unknown()).default({}) })
    .strict()
    .superRefine((e, ctx) => {
      const r = EVENTOS_NAVEGADOR[e.nome].safeParse(e.props);
      if (!r.success) ctx.addIssue({ code: "custom", path: ["props"], message: "propriedades inválidas para o evento" });
      else if (new TextEncoder().encode(JSON.stringify(r.data)).length > MAX_PROPS_BYTES) ctx.addIssue({ code: "custom", path: ["props"], message: "props acima de 1 KB" });
    });

/** Lote de 1 a 20 itens; cada um é conferido à parte (`separarEventos`): o inválido é descartado, os outros gravados. */
const lote = z.array(z.unknown()).min(1).max(MAX_EVENTOS_LOTE);

/** `POST /api/contas/:contaId/eventos` (membro ativo da conta). */
export const esquemaEventosConta = z.object({ eventos: lote }).strict();
export const eventoDaConta = eventoNavegador(Object.keys(EVENTOS_NAVEGADOR) as EventoNavegador[]);

/** `POST /api/eventos` (visitante sem sessão): `sessaoAnonimaId` aleatório do `sessionStorage`, só antes do cadastro. */
export const esquemaEventosAnonimos = z.object({ sessaoAnonimaId: z.uuid(), eventos: lote }).strict();
export const eventoAnonimo = eventoNavegador(EVENTOS_ANONIMOS);

export type EventoValido = z.infer<typeof eventoDaConta>;

/** Separa os eventos válidos (nome do catálogo e da rota, props do esquema dele) dos descartados. */
export function separarEventos(eventos: unknown[], esquema: z.ZodType<EventoValido>): { validos: EventoValido[]; descartados: number } {
  const validos = eventos.flatMap((e) => {
    const r = esquema.safeParse(e);
    return r.success ? [r.data] : [];
  });
  return { validos, descartados: eventos.length - validos.length };
}

/** Props de um evento de servidor, ou null se não batem com o catálogo (o Worker loga e não grava). */
export function propsServidor<E extends EventoServidor>(nome: E, p: PropsServidor<E>): Record<string, unknown> | null {
  const r = EVENTOS_SERVIDOR[nome].safeParse(p);
  return r.success ? (r.data as Record<string, unknown>) : null;
}
