// Textos dos e-mails da fase 1. Só texto puro: chega bem em qualquer leitor.
const assinatura = "\n\n— Central do Correspondente";

export function emailVerificacao(url: string, nome: string) {
  return {
    assunto: "Confirme seu e-mail — Central do Correspondente",
    texto: `Olá, ${nome}!\n\nPara confirmar seu cadastro, abra o link:\n${url}\n\nSe não foi você, é só ignorar este e-mail.${assinatura}`,
  };
}

export function emailRecuperarSenha(url: string, nome: string) {
  return {
    assunto: "Nova senha — Central do Correspondente",
    texto: `Olá, ${nome}!\n\nPara criar uma senha nova, abra o link:\n${url}\n\nSe não foi você que pediu, ignore este e-mail: sua senha continua a mesma.${assinatura}`,
  };
}

export function emailContaExistente(urlEntrar: string, nome: string) {
  return {
    assunto: "Você já tem conta — Central do Correspondente",
    texto: `Olá, ${nome}!\n\nAlguém tentou criar uma conta com este e-mail, mas ela já existe. Para entrar ou criar um escritório, use:\n${urlEntrar}\n\nSe esqueceu a senha, peça uma nova na tela de entrada.${assinatura}`,
  };
}

const NOME_PERFIL = { funcionaria: "funcionária", corretor: "corretor parceiro" } as const;

export function emailConvite(url: string, nomeEscritorio: string, perfil: keyof typeof NOME_PERFIL) {
  return {
    assunto: `Convite para ${nomeEscritorio} — Central do Correspondente`,
    texto: `Olá!\n\n${nomeEscritorio} convidou você para acessar o Central do Correspondente como ${NOME_PERFIL[perfil]}.\n\nPara aceitar, abra o link (vale 7 dias):\n${url}${assinatura}`,
  };
}

/** RF-27 / P-07: aviso a G e F antes de apagar os anexos pelo prazo (RN-14). */
export function emailAvisoAnexos(nome: string, escritorio: string, clientes: { nome: string; data: string }[], urlClientes: string) {
  const lista = clientes.map((c) => `• ${c.nome}: ${c.data}`).join("\n");
  return {
    assunto: `Anexos serão apagados em breve — ${escritorio}`,
    texto:
      `Olá, ${nome}!\n\nPelo prazo de 30 dias depois da assinatura (ou do cancelamento), os anexos destes processos de ${escritorio} serão apagados nas datas abaixo:\n\n${lista}\n\n` +
      `Se precisar de algum arquivo, baixe antes na ficha do cliente:\n${urlClientes}\n\nA ficha e a marcação dos documentos recebidos continuam.${assinatura}`,
  };
}

/** §3.7: aviso 7 dias antes de apagar os dados da conta cancelada (só ao gestor). */
export function emailAvisoExclusao(nome: string, escritorio: string, data: string, urlAssinatura: string) {
  return {
    assunto: `Os dados de ${escritorio} serão apagados em ${data}`,
    texto:
      `Olá, ${nome}!\n\nOs dados do escritório ${escritorio} serão apagados em ${data}. Exporte os dados agora ou assine de novo para manter tudo:\n${urlAssinatura}\n\n` +
      `Depois dessa data não é possível recuperar os dados.${assinatura}`,
  };
}

/** §3.7: suspensa ou cortesia vencida há 90 dias passou a cancelada (e-mail próprio, diferente do aviso de 7 dias). */
export function emailContaCancelada(nome: string, escritorio: string, data: string, urlAssinatura: string) {
  return {
    assunto: `Assinatura de ${escritorio} cancelada`,
    texto:
      `Olá, ${nome}!\n\nA assinatura do escritório ${escritorio} foi cancelada depois de 90 dias sem pagamento. Os dados continuam disponíveis, em modo leitura, até ${data}; depois disso serão apagados.\n\n` +
      `Para exportar os dados ou assinar de novo:\n${urlAssinatura}${assinatura}`,
  };
}

/** T-1: volume de telemetria do dia acima do limite (aos administradores do sistema; só contagens). */
export function emailVolumeTelemetria(data: string, anonimos: number, total: number) {
  return {
    assunto: `Telemetria acima do esperado em ${data}`,
    texto:
      `A rotina diária contou ${total} eventos de produto em ${data}, ${anonimos} deles de visitantes sem conta (POST /api/eventos).\n\n` +
      `Conferir a regra de rate limit "eventos-anonimos" da Cloudflare e o log "telemetria_volume_alto" no Workers Logs.${assinatura}`,
  };
}

/** Confirmação imediata do pedido de arrependimento (CDC art. 49; Decreto 7.962/2013, art. 5º, §4º). */
export function emailDesistencia(nome: string, escritorio: string, data: string, urlEstorno: string | null) {
  return {
    assunto: `Recebemos o pedido de desistência de ${escritorio}`,
    texto:
      `Olá, ${nome}!\n\nRecebemos em ${data} o seu pedido de desistência da assinatura do escritório ${escritorio}. A assinatura foi cancelada e o valor pago será devolvido integralmente pelo Asaas.\n\n` +
      (urlEstorno
        ? `O pagamento foi por boleto: informe a conta que recebe a devolução neste link do Asaas:\n${urlEstorno}\n\n`
        : "No cartão, o estorno aparece na fatura; no Pix, volta para a conta que pagou.\n\n") +
      `Os dados do escritório continuam disponíveis em modo leitura por 90 dias, para exportar.${assinatura}`,
  };
}

/** D-44: desistência pedida; o estorno fica no Asaas aguardando a autorização de ação crítica (aos adminSistema). */
export function emailAutorizarEstorno(escritorio: string, valor: string, faturas: string[]) {
  return {
    assunto: `Autorize o estorno de ${valor} no Asaas (${escritorio})`,
    texto:
      `O escritório ${escritorio} desistiu da assinatura dentro dos 7 dias. O app pediu ao Asaas o estorno de ${valor}, que fica parado até a autorização de ação crítica no painel do Asaas (token por SMS ou app).\n\n` +
      `Cobranças: ${faturas.join(", ")}.\n\nSem a autorização, o dinheiro não volta ao cliente.${assinatura}`,
  };
}

/** Lembrete diário (RF-35, DESIGN_SPEC §5.5): só a quantidade e o link; nada de nome de cliente, CPF ou valor. */
/** "3 cobranças para hoje" / "1 cobrança para hoje" (DESIGN_SPEC §5.5): assunto do e-mail e título do push. */
export const tituloLembrete = (n: number) => `${n} ${n === 1 ? "cobrança" : "cobranças"} para hoje`;

export function emailLembrete(nome: string, escritorio: string, qtd: number, urlCobrar: string, urlAvisos: string) {
  const cobrancas = qtd === 1 ? "1 cobrança vencida" : `${qtd} cobranças vencidas`;
  return {
    assunto: tituloLembrete(qtd),
    texto:
      `Olá, ${nome}!\n\nVocê tem ${cobrancas} ou para hoje em ${escritorio}. Abra Cobrar hoje:\n${urlCobrar}\n\n` +
      `Para não receber mais este e-mail, desligue em Avisos no app:\n${urlAvisos}${assinatura}`,
  };
}
