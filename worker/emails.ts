// Textos dos e-mails. Cada um sai em HTML (logo, título e botão) e em texto puro, para leitores sem HTML.
import { FORNECEDOR } from "../src/regras/fornecedor";

// endereço fixo da produção: o e-mail fica guardado anos e a imagem precisa continuar no mesmo lugar
const LOGO = "https://central-correspondente.wdias.tech/apple-touch-icon.png";
const assinatura = "\n\n— Central do Correspondente";

type Conteudo = {
  assunto: string;
  /** Título grande no HTML; o texto puro começa direto pela saudação. */
  titulo: string;
  /** Nome para "Olá, nome!"; `null` para só "Olá!"; omitido, sem saudação (e-mails internos). */
  ola?: string | null;
  paragrafos: string[];
  botao?: { rotulo: string; url: string };
  /** Parágrafos depois do botão, em letra menor. */
  depois?: string[];
};

const escapar = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const comQuebras = (s: string) => escapar(s).replace(/\n/g, "<br>");

const FONTE = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function montar({ assunto, titulo, ola, paragrafos, botao, depois = [] }: Conteudo) {
  const saudacao = ola === undefined ? [] : [ola ? `Olá, ${ola}!` : "Olá!"];
  const texto =
    [...saudacao, ...paragrafos].join("\n\n") +
    (botao ? `\n\n${botao.rotulo}:\n${botao.url}` : "") +
    (depois.length ? `\n\n${depois.join("\n\n")}` : "") +
    assinatura;

  const p = (s: string, cor = "#3f3f46", tamanho = 16) =>
    `<p style="margin:0 0 16px;${FONTE};font-size:${tamanho}px;line-height:1.6;color:${cor}">${comQuebras(s)}</p>`;
  const url = botao ? escapar(botao.url) : "";
  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapar(assunto)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f5">
<div style="display:none;max-height:0;overflow:hidden">${escapar(paragrafos[0] ?? titulo)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:28px 32px 0">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="vertical-align:middle"><img src="${LOGO}" width="40" height="40" alt="" style="display:block;border:0;border-radius:8px"></td>
<td style="vertical-align:middle;padding-left:12px;${FONTE};font-size:15px;font-weight:600;color:#0a0a0a">Central do Correspondente</td>
</tr></table>
</td></tr>
<tr><td style="padding:28px 32px 8px">
<h1 style="margin:0 0 20px;${FONTE};font-size:24px;line-height:1.3;font-weight:600;color:#0a0a0a">${escapar(titulo)}</h1>
${saudacao.map((s) => p(s, "#0a0a0a")).join("\n")}
${paragrafos.map((s) => p(s)).join("\n")}
${
  botao
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td style="background:#0a0a0a;border-radius:8px">
<a href="${url}" style="display:inline-block;padding:14px 24px;${FONTE};font-size:16px;font-weight:600;color:#ffffff;text-decoration:none">${escapar(botao.rotulo)}</a>
</td></tr></table>
${p("Se o botão não abrir, copie este endereço no navegador:", "#71717a", 13)}
<p style="margin:0 0 20px;${FONTE};font-size:13px;line-height:1.5;word-break:break-all"><a href="${url}" style="color:#1d4ed8">${url}</a></p>`
    : ""
}
${depois.map((s) => p(s, "#52525b", 14)).join("\n")}
</td></tr>
<tr><td style="padding:20px 32px 28px;border-top:1px solid #e4e4e7">
<p style="margin:0;${FONTE};font-size:12px;line-height:1.6;color:#71717a">E-mail automático da Central do Correspondente. Dúvidas? Escreva para <a href="mailto:${FORNECEDOR.emailContato}" style="color:#52525b">${FORNECEDOR.emailContato}</a>.</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
  return { assunto, texto, html };
}

export function emailVerificacao(url: string, nome: string) {
  return montar({
    assunto: "Confirme seu e-mail — Central do Correspondente",
    titulo: "Boas-vindas à Central do Correspondente",
    ola: nome,
    paragrafos: [
      "Que bom ter você aqui. Falta só confirmar o seu e-mail para começar a organizar os processos, as cobranças e os corretores do seu escritório.",
      "Depois de confirmar, no app você vai:\n• pagar a assinatura, no cartão ou no Pix, e liberar o escritório;\n• cadastrar os clientes ou importar a planilha que você já usa;\n• ver todo dia quem precisa ser cobrado.",
    ],
    botao: { rotulo: "Confirmar meu e-mail", url },
    depois: [
      "O link vale por 1 hora. Se vencer, é só entrar com seu e-mail e senha que mandamos outro.",
      "Se não foi você que criou a conta, ignore este e-mail.",
    ],
  });
}

export function emailRecuperarSenha(url: string, nome: string) {
  return montar({
    assunto: "Nova senha — Central do Correspondente",
    titulo: "Crie uma senha nova",
    ola: nome,
    paragrafos: ["Recebemos um pedido para trocar a senha da sua conta."],
    botao: { rotulo: "Criar senha nova", url },
    depois: ["Se não foi você que pediu, ignore este e-mail: sua senha continua a mesma."],
  });
}

export function emailContaExistente(urlEntrar: string, nome: string) {
  return montar({
    assunto: "Você já tem conta — Central do Correspondente",
    titulo: "Você já tem uma conta",
    ola: nome,
    paragrafos: ["Alguém tentou criar uma conta com este e-mail, mas ela já existe. Para entrar ou criar um escritório, use a sua conta."],
    botao: { rotulo: "Entrar", url: urlEntrar },
    depois: ["Se esqueceu a senha, peça uma nova na tela de entrada."],
  });
}

const NOME_PERFIL = { funcionaria: "funcionária", corretor: "corretor parceiro" } as const;

export function emailConvite(url: string, nomeEscritorio: string, perfil: keyof typeof NOME_PERFIL) {
  return montar({
    assunto: `Convite para ${nomeEscritorio} — Central do Correspondente`,
    titulo: `Convite para ${nomeEscritorio}`,
    ola: null,
    paragrafos: [`${nomeEscritorio} convidou você para acessar a Central do Correspondente como ${NOME_PERFIL[perfil]}.`],
    botao: { rotulo: "Aceitar o convite", url },
    depois: ["O convite vale por 7 dias."],
  });
}

/** RF-27 / P-07: aviso a G e F antes de apagar os anexos pelo prazo (RN-14). */
export function emailAvisoAnexos(nome: string, escritorio: string, clientes: { nome: string; data: string }[], urlClientes: string) {
  return montar({
    assunto: `Anexos serão apagados em breve — ${escritorio}`,
    titulo: "Anexos serão apagados em breve",
    ola: nome,
    paragrafos: [
      `Pelo prazo de 30 dias depois da assinatura (ou do cancelamento), os anexos destes processos de ${escritorio} serão apagados nas datas abaixo:`,
      clientes.map((c) => `• ${c.nome}: ${c.data}`).join("\n"),
      "Se precisar de algum arquivo, baixe antes na ficha do cliente.",
    ],
    botao: { rotulo: "Abrir os clientes", url: urlClientes },
    depois: ["A ficha e a marcação dos documentos recebidos continuam."],
  });
}

/** §3.7: aviso 7 dias antes de apagar os dados da conta cancelada (só ao gestor). */
export function emailAvisoExclusao(nome: string, escritorio: string, data: string, urlAssinatura: string) {
  return montar({
    assunto: `Os dados de ${escritorio} serão apagados em ${data}`,
    titulo: `Os dados serão apagados em ${data}`,
    ola: nome,
    paragrafos: [`Os dados do escritório ${escritorio} serão apagados em ${data}. Exporte os dados agora ou assine de novo para manter tudo.`],
    botao: { rotulo: "Abrir a assinatura", url: urlAssinatura },
    depois: ["Depois dessa data não é possível recuperar os dados."],
  });
}

/** §3.7: suspensa ou cortesia vencida há 90 dias passou a cancelada (e-mail próprio, diferente do aviso de 7 dias). */
export function emailContaCancelada(nome: string, escritorio: string, data: string, urlAssinatura: string) {
  return montar({
    assunto: `Assinatura de ${escritorio} cancelada`,
    titulo: "Assinatura cancelada",
    ola: nome,
    paragrafos: [
      `A assinatura do escritório ${escritorio} foi cancelada depois de 90 dias sem pagamento. Os dados continuam disponíveis, em modo leitura, até ${data}; depois disso serão apagados.`,
    ],
    botao: { rotulo: "Exportar ou assinar de novo", url: urlAssinatura },
  });
}

/** T-1: volume de telemetria do dia acima do limite (aos administradores do sistema; só contagens). */
export function emailVolumeTelemetria(data: string, anonimos: number, total: number) {
  return montar({
    assunto: `Telemetria acima do esperado em ${data}`,
    titulo: "Telemetria acima do esperado",
    paragrafos: [
      `A rotina diária contou ${total} eventos de produto em ${data}, ${anonimos} deles de visitantes sem conta (POST /api/eventos).`,
      `Conferir a regra de rate limit "eventos-anonimos" da Cloudflare e o log "telemetria_volume_alto" no Workers Logs.`,
    ],
  });
}

/** Confirmação imediata do pedido de arrependimento (CDC art. 49; Decreto 7.962/2013, art. 5º, §4º). */
export function emailDesistencia(nome: string, escritorio: string, data: string, urlEstorno: string | null) {
  return montar({
    assunto: `Recebemos o pedido de desistência de ${escritorio}`,
    titulo: "Recebemos o seu pedido de desistência",
    ola: nome,
    paragrafos: [
      `Recebemos em ${data} o seu pedido de desistência da assinatura do escritório ${escritorio}. A assinatura foi cancelada e o valor pago será devolvido integralmente pelo Asaas.`,
      urlEstorno
        ? "O pagamento foi por boleto: informe no Asaas a conta que recebe a devolução."
        : "No cartão, o estorno aparece na fatura; no Pix, volta para a conta que pagou.",
    ],
    ...(urlEstorno ? { botao: { rotulo: "Informar a conta no Asaas", url: urlEstorno } } : {}),
    depois: ["Os dados do escritório continuam disponíveis em modo leitura por 90 dias, para exportar."],
  });
}

/** D-44: desistência pedida; o estorno fica no Asaas aguardando a autorização de ação crítica (aos adminSistema). */
export function emailAutorizarEstorno(escritorio: string, valor: string, faturas: string[]) {
  return montar({
    assunto: `Autorize o estorno de ${valor} no Asaas (${escritorio})`,
    titulo: `Autorize o estorno de ${valor}`,
    paragrafos: [
      `O escritório ${escritorio} desistiu da assinatura dentro dos 7 dias. O app pediu ao Asaas o estorno de ${valor}, que fica parado até a autorização de ação crítica no painel do Asaas (token por SMS ou app).`,
      `Cobranças: ${faturas.join(", ")}.`,
      "Sem a autorização, o dinheiro não volta ao cliente.",
    ],
  });
}

/** "3 cobranças para hoje" / "1 cobrança para hoje" (DESIGN_SPEC §5.5): assunto do e-mail e título do push. */
export const tituloLembrete = (n: number) => `${n} ${n === 1 ? "cobrança" : "cobranças"} para hoje`;

/** Lembrete diário (RF-35, DESIGN_SPEC §5.5): só a quantidade e o link; nada de nome de cliente, CPF ou valor. */
export function emailLembrete(nome: string, escritorio: string, qtd: number, urlCobrar: string, urlAvisos: string) {
  const cobrancas = qtd === 1 ? "1 cobrança vencida" : `${qtd} cobranças vencidas`;
  return montar({
    assunto: tituloLembrete(qtd),
    titulo: tituloLembrete(qtd),
    ola: nome,
    paragrafos: [`Você tem ${cobrancas} ou para hoje em ${escritorio}.`],
    botao: { rotulo: "Abrir Cobrar hoje", url: urlCobrar },
    depois: [`Para não receber mais este e-mail, desligue em Avisos no app: ${urlAvisos}`],
  });
}
