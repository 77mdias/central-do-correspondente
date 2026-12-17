import { z } from "zod";
import { ETAPAS, type Etapa, INTERVALOS, type Intervalo, MODALIDADES, type Modalidade } from "./catalogo";
import { normalizarDocumento, tipoDocumento, validarCpf } from "./documento";

// Os mesmos esquemas validam o formulário na SPA e o pedido no Worker.

export const esquemaCredenciais = z.object({
  nome: z.string().trim().min(2, "Informe seu nome").max(120),
  email: z.email("E-mail inválido").trim().toLowerCase(),
  senha: z.string().min(8, "A senha precisa de pelo menos 8 caracteres").max(128),
});

export const esquemaEscritorio = z.object({
  nomeEscritorio: z.string().trim().min(2, "Informe o nome do escritório").max(120),
  documento: z
    .string()
    .refine((d) => tipoDocumento(d) !== null, "CPF ou CNPJ inválido")
    .transform(normalizarDocumento),
  plano: z.enum(["simples", "com_corretores"]),
  aceitouTermos: z.literal(true, "É preciso aceitar os termos"),
});

/** Cadastro deslogado: credenciais + escritório. */
export const esquemaCadastro = esquemaEscritorio.extend(esquemaCredenciais.shape);

export const esquemaConvite = z.object({
  email: z.email("E-mail inválido").trim().toLowerCase(),
  perfil: z.enum(["funcionaria", "corretor"]),
  corretorId: z.uuid().optional(),
});

export const esquemaAceite = z.object({
  nome: z.string().trim().min(2).max(120).optional(),
  senha: z.string().min(8).max(128).optional(),
  aceitouTermos: z.literal(true, "É preciso aceitar os termos"),
});

/** Nomes dos campos com erro, na ordem do esquema. */
export function camposComErro(e: z.ZodError): string[] {
  return [...new Set(e.issues.map((i) => String(i.path[0])))];
}

// ── Fase 2: clientes, corretores, documentos e remuneração (RF-19) ────────

/** Texto vazio (ou só espaços) vira null antes de validar. */
const vazioNulo = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

const texto = (max: number) => z.preprocess(vazioNulo, z.string().trim().max(max).nullable());

const cpf = z.preprocess(
  vazioNulo,
  z
    .string()
    .transform((d) => d.replace(/\D/g, ""))
    .refine(validarCpf, "CPF inválido")
    .nullable(),
);

/** Telefone brasileiro com DDD: 10 ou 11 dígitos, guardado só com dígitos. */
const telefone = z.preprocess(
  vazioNulo,
  z
    .string()
    .transform((d) => d.replace(/\D/g, ""))
    .refine((d) => /^\d{10,11}$/.test(d), "Telefone com DDD: 10 ou 11 dígitos")
    .nullable(),
);

const email = z.preprocess(vazioNulo, z.email("E-mail inválido").trim().toLowerCase().nullable());
const centavos = z.preprocess(vazioNulo, z.int().min(0).max(1e13).nullable());
const dia = z.preprocess(vazioNulo, z.iso.date("Data inválida").nullable());

export const ETAPA = z.enum(ETAPAS.map((e) => e.codigo) as [Etapa, ...Etapa[]]);
export const MODALIDADE = z.enum(MODALIDADES.map((m) => m.codigo) as [Modalidade, ...Modalidade[]]);

const camposCliente = {
  nome: z.string().trim().min(1, "Informe o nome").max(160),
  cpf,
  whatsapp: telefone,
  email,
  modalidade: z.preprocess(vazioNulo, MODALIDADE.nullable()),
  corretorId: z.preprocess(vazioNulo, z.uuid().nullable()),
  etapa: ETAPA,
  valorImovelCentavos: centavos,
  valorFinanciadoCentavos: centavos,
  valorAvaliacaoCentavos: centavos,
  entradaCentavos: centavos,
  fgtsCentavos: centavos,
  subsidioCentavos: centavos,
  numeroContrato: texto(60),
  dataAssinatura: dia,
  proximaCobranca: dia,
  intervaloCobranca: z.union(INTERVALOS.map((i) => z.literal(i)) as [z.ZodLiteral<1>, ...z.ZodLiteral<Intervalo>[]]),
  observacoes: texto(5000),
};

/** Novo cliente (RF-10): só o nome é obrigatório; etapa, cobrança e intervalo vêm do RF-11. */
export const esquemaNovoCliente = z.object({
  nome: camposCliente.nome,
  cpf: camposCliente.cpf.optional(),
  whatsapp: camposCliente.whatsapp.optional(),
  email: camposCliente.email.optional(),
  modalidade: camposCliente.modalidade.optional(),
  corretorId: camposCliente.corretorId.optional(),
  valorImovelCentavos: camposCliente.valorImovelCentavos.optional(),
  valorFinanciadoCentavos: camposCliente.valorFinanciadoCentavos.optional(),
});

/** Salvamento automático (RF-15): só os campos enviados; pelo menos um. */
export const esquemaClienteParcial = z
  .object(camposCliente)
  .partial()
  .refine((o) => Object.keys(o).length > 0, "Nada para salvar");

export const esquemaCorretor = z.object({
  nome: z.string().trim().min(1, "Informe o nome").max(120),
  imobiliaria: texto(120).optional(),
  whatsapp: telefone.optional(),
  creci: texto(40).optional(),
  email: email.optional(),
});
export const esquemaCorretorParcial = esquemaCorretor.partial().refine((o) => Object.keys(o).length > 0, "Nada para salvar");

export const esquemaNota = z.object({ texto: z.string().trim().min(1, "Escreva a anotação").max(5000) });

export const esquemaDocumento = z.object({ recebido: z.boolean() });

export const esquemaRemuneracao = z
  .object({ pctProprio: z.preprocess(vazioNulo, z.number().min(0).max(100).nullable()), recebidaEm: dia })
  .partial()
  .refine((o) => Object.keys(o).length > 0, "Nada para salvar");

export const esquemaPercentual = z.object({
  percentual: z
    .number()
    .min(0, "De 0 a 100")
    .max(100, "De 0 a 100")
    .refine((p) => Math.abs(Math.round(p * 1000) - p * 1000) < 1e-6, "No máximo 3 casas decimais"),
});

// ── Fase 4: contrato das rotas novas (docs/ARQUITETURA.md, "Fase 4") ─────
// Pedidos e respostas. As rotas chegam do PR 2 em diante; até lá a SPA usa mock neste formato.

const PLANO = z.enum(["simples", "com_corretores"]);
const PERFIL = z.enum(["gestor", "funcionaria", "corretor"]);
export const STATUS_ASSINATURA = z.enum(["pendente", "ativa", "em_atraso", "suspensa", "cancelada"]);
const diaIso = z.iso.date();
const instante = z.iso.datetime({ offset: true });
const centavosInt = z.int().min(0);
/** Link do Asaas (fatura ou estorno): o Worker só devolve https em asaas.com ou subdomínio dele. */
export const urlAsaas = z.url({ protocol: /^https$/, hostname: /^(.+\.)?asaas\.com$/ });

/** `GET /api/eu`, por escritório: o que já vinha e o estado da assinatura para as faixas. */
export const esquemaEscritorioResumo = z.object({
  contaId: z.uuid(),
  nomeEscritorio: z.string(),
  perfil: PERFIL,
  plano: PLANO,
  statusAssinatura: STATUS_ASSINATURA,
  ativa: z.boolean(), // pode gravar (conta_ativa)
  ativaAte: diaIso.nullable(), // cortesia
  faturaVencidaEm: diaIso.nullable(), // vencimento_em_aberto
  acessoAte: diaIso.nullable(), // fim do período pago com cancelamento agendado
  cancelamentoAgendado: z.boolean(),
  exclusaoEm: diaIso.nullable(), // conta cancelada: dia em que os dados serão apagados (retenção de 90 dias)
});

export const esquemaEu = z.object({
  usuario: z.object({ id: z.uuid(), nome: z.string(), email: z.email(), adminSistema: z.boolean() }),
  escritorios: z.array(esquemaEscritorioResumo),
  termosPendentes: z.boolean(),
});

/** Situação de uma fatura como a tela mostra (traduzida do status do Asaas no Worker). */
export const STATUS_FATURA = z.enum(["em_aberto", "vencida", "paga", "estornada"]);
export const STATUS_ESTORNO = z.enum(["em_processamento", "estornado", "recusado"]);
const estorno = z.object({ status: STATUS_ESTORNO, url: urlAsaas.optional() }); // url: boleto, o pagador informa a conta no Asaas

/** `GET /api/contas/:contaId/assinatura` (só gestor). Datas de calendário em `AAAA-MM-DD`. */
/** Forma de pagamento escolhida no app (D-44: sem boleto); o Asaas recebe CREDIT_CARD ou PIX. */
export const FORMAS_PAGAMENTO = ["cartao", "pix"] as const;
export const esquemaAssinatura = z.object({
  plano: PLANO,
  status: STATUS_ASSINATURA,
  valorCentavos: centavosInt,
  documentoMascarado: z.string(), // CPF/CNPJ do titular, só com os últimos dígitos
  proximoVencimento: diaIso.nullable(),
  ultimaFatura: z
    // forma: a escolhida para a fatura (cartão ou Pix; nula se o Asaas não disser); a tela de pagamento começa por ela
    .object({ vencimento: diaIso, valorCentavos: centavosInt, status: STATUS_FATURA, url: urlAsaas, forma: z.enum(FORMAS_PAGAMENTO).nullable() })
    .nullable(),
  canceladaEm: instante.nullable(),
  acessoAte: diaIso.nullable(),
  primeiroPagamentoEm: diaIso.nullable(),
  podeDesistir: z.boolean(), // 7 dias do primeiro pagamento (CDC art. 49), calculado no servidor
  estorno: estorno.nullable(),
});

/** `POST …/assinatura`: pagar ou assinar de novo; repetir devolve a mesma fatura. */
export const esquemaFaturaUrl = z.object({ faturaUrl: urlAsaas });
/** `POST …/assinatura/conferir` ("Já paguei") e `POST …/assinatura/retomar`. */
export const esquemaStatusAssinatura = z.object({ status: STATUS_ASSINATURA });
/** 429 do "Já paguei": no máximo 1 conferência a cada 30 s por conta. */
export const esquemaAguarde = z.object({ erro: z.literal("aguarde"), tentarEm: instante });

export const esquemaTrocarPlano = z.object({ plano: PLANO });
export const esquemaPlanoTrocado = z.object({ plano: PLANO, desativados: z.int().min(0) });

/** Motivo do cancelamento: só lista fechada, nunca texto livre. "Prefiro não dizer" = sem motivo. */
export const MOTIVOS_CANCELAMENTO = ["preco", "nao_usou", "faltou_recurso", "outro_sistema", "outro"] as const;
export const esquemaCancelar = z.object({ motivo: z.enum(MOTIVOS_CANCELAMENTO).optional() }).strict();
export const esquemaPagar = z.object({ forma: z.enum(FORMAS_PAGAMENTO) }).strict();
export const esquemaCancelado = z.object({ acessoAte: diaIso });
export const esquemaDesistencia = z.object({ estorno });

/** 403 de escrita em conta que não grava (pendente, suspensa, cancelada ou cortesia vencida). */
export const esquemaContaSomenteLeitura = z.object({ erro: z.literal("conta_somente_leitura"), status: STATUS_ASSINATURA });

/**
 * Painel do sistema: `GET /api/sistema/contas?busca=&status=&cortesia=true`. `cortesia=true` traz só as contas com
 * `ativa_ate >= hoje_br()` (cortesia não é status: combina com `busca` e `status`); ausente ou `false` não filtra.
 */
export const esquemaBuscaContasSistema = z.object({
  busca: z.string().trim().max(120).optional(),
  status: STATUS_ASSINATURA.optional(),
  cortesia: z.stringbool().optional(),
});
export const esquemaContasSistema = z.object({
  contas: z.array(
    z.object({
      id: z.uuid(),
      nomeEscritorio: z.string(),
      emailGestor: z.email().nullable(),
      documentoMascarado: z.string(),
      plano: PLANO,
      status: STATUS_ASSINATURA,
      ativaAte: diaIso.nullable(),
      criadaEm: instante,
    }),
  ),
  // as duas contagens são sempre sobre todas as contas, sem os filtros (os números dos filtros não mudam ao filtrar)
  contagem: z.record(STATUS_ASSINATURA, z.int().min(0)),
  contagemCortesia: z.int().min(0),
});
/** `PATCH /api/sistema/contas/:id`: `ativaAte: null` encerra a cortesia; ausente mantém. */
export const esquemaCortesia = z
  .object({ plano: PLANO.optional(), ativaAte: diaIso.nullable().optional() })
  .strict()
  .refine((o) => Object.keys(o).length > 0, "Nada para salvar");

/**
 * Serviços de push dos navegadores (Chrome, Edge, Firefox, Safari): o Worker só manda pedido para eles, nunca para
 * uma URL qualquer de quem se cadastrou (parecer do Sentinel no #60).
 */
const SERVICOS_PUSH = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com|([a-z0-9-]+\.)*push\.apple\.com)$/;
const endpointPush = z
  .url({ protocol: /^https$/ })
  .max(2000)
  .refine((u) => SERVICOS_PUSH.test(new URL(u).hostname), "Serviço de push desconhecido");

/** Lembrete diário: inscrição de push deste aparelho (formato do PushSubscription.toJSON()). */
export const esquemaInscricaoPush = z.object({
  endpoint: endpointPush,
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});
export const esquemaRemoverPush = z.object({ endpoint: z.url({ protocol: /^https$/ }).max(2000) });
/** `GET /api/push/chave`: chave VAPID pública. */
export const esquemaChavePush = z.object({ chave: z.string() });
/** `POST /api/push/teste`: aparelhos do usuário que receberam o teste (1 por minuto). */
export const esquemaTestePush = z.object({ enviados: z.int().min(0) });

/** `GET` e `PUT /api/contas/:contaId/preferencias`, por membro. */
export const esquemaPreferencias = z.object({ lembreteEmail: z.boolean() });

/** `GET …/vgv/relatorio?de=&ate=` (só gestor). */
export const esquemaPeriodoRelatorio = z
  .object({ de: diaIso, ate: diaIso })
  .refine((p) => p.de <= p.ate, { message: "Período invertido", path: ["ate"] });

/**
 * `GET /api/contas/:contaId/exportacao` (só gestor, H7): os dados do escritório, sem anexos e sem nada de outra conta.
 * O navegador monta o ZIP com um CSV por lista. Datas de calendário em `AAAA-MM-DD`; instantes em ISO com fuso.
 */
const centavosOuNulo = centavosInt.nullable();
const pct = z.number().min(0).max(100).nullable();
export const esquemaExportacao = z.object({
  geradoEm: instante,
  escritorio: z.object({ nome: z.string(), statusAssinatura: STATUS_ASSINATURA, exclusaoEm: diaIso.nullable() }),
  clientes: z.array(
    z.object({
      id: z.uuid(),
      corretorId: z.uuid().nullable(),
      nome: z.string(),
      cpf: z.string().nullable(),
      whatsapp: z.string().nullable(),
      email: z.string().nullable(),
      modalidade: MODALIDADE.nullable(),
      etapa: ETAPA,
      valorImovelCentavos: centavosOuNulo,
      valorFinanciadoCentavos: centavosOuNulo,
      valorAvaliacaoCentavos: centavosOuNulo,
      entradaCentavos: centavosOuNulo,
      fgtsCentavos: centavosOuNulo,
      subsidioCentavos: centavosOuNulo,
      numeroContrato: z.string().nullable(),
      dataAssinatura: diaIso.nullable(),
      proximaCobranca: diaIso.nullable(),
      intervaloCobranca: z.int(),
      qtdCobrancas: z.int(),
      ultimaCobranca: instante.nullable(),
      observacoes: z.string().nullable(),
      finalizadoEm: instante.nullable(),
      pctContrato: pct, // remuneração (RN-17): vai porque só o gestor exporta
      pctProprio: pct,
      remuneracaoRecebidaEm: diaIso.nullable(),
      criadoEm: instante,
      atualizadoEm: instante,
    }),
  ),
  corretores: z.array(
    z.object({
      id: z.uuid(),
      nome: z.string(),
      imobiliaria: z.string().nullable(),
      whatsapp: z.string().nullable(),
      creci: z.string().nullable(),
      email: z.string().nullable(),
      criadoEm: instante,
      atualizadoEm: instante,
    }),
  ),
  // só os marcados como recebidos
  documentos: z.array(z.object({ clienteId: z.uuid(), tipo: z.string(), nome: z.string(), recebidoEm: diaIso })),
  historico: z.array(
    z.object({
      id: z.uuid(),
      clienteId: z.uuid(),
      tipo: z.enum(["nota", "etapa", "cobranca", "documento", "contrato", "sistema"]),
      texto: z.string(),
      criadoEm: instante,
    }),
  ),
});
export type Exportacao = z.infer<typeof esquemaExportacao>;
