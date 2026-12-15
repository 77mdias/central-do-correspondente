import { api } from "@/api";
import { ETAPAS, MODALIDADES } from "@/regras/catalogo";
import { data, dataHora, gerarCsv, reais } from "@/regras/csv";
import { hojeBr } from "@/regras/datas";
import { type Exportacao, esquemaExportacao } from "@/regras/esquemas";

// Exportação dos dados do escritório (H7, DESIGN_SPEC §5.7, ARQUITETURA §11): a rota devolve o JSON, e o ZIP com um
// CSV por lista é montado aqui, com o fflate carregado só ao exportar.

const ETAPA = Object.fromEntries(ETAPAS.map((e) => [e.codigo, e.nome]));
const MODALIDADE = Object.fromEntries(MODALIDADES.map((m) => [m.codigo, m.nome]));
const TIPO_HISTORICO: Record<Exportacao["historico"][number]["tipo"], string> = {
  nota: "Nota",
  etapa: "Etapa",
  cobranca: "Cobrança",
  documento: "Documento",
  contrato: "Contrato",
  sistema: "Sistema",
};
// com a máscara, a planilha lê como texto e não perde o zero do começo
const cpf = (d: string | null) => d?.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
const telefone = (d: string | null) => d?.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");

/** Os quatro CSV do ZIP, pelo nome do arquivo. Escritório vazio: só os cabeçalhos. */
export function arquivosDaExportacao(d: Exportacao): Record<string, string> {
  const corretor = new Map(d.corretores.map((c) => [c.id, c.nome]));
  const cliente = new Map(d.clientes.map((c) => [c.id, c.nome]));
  return {
    "clientes.csv": gerarCsv(
      [
        "ID", "Nome", "CPF", "WhatsApp", "E-mail", "Corretor", "ID do corretor", "Modalidade", "Etapa", "Valor do imóvel (R$)",
        "Valor financiado (R$)", "Valor da avaliação (R$)", "Entrada (R$)", "FGTS (R$)", "Subsídio (R$)", "Número do contrato",
        "Data da assinatura", "Próxima cobrança", "Intervalo de cobrança (dias)", "Cobranças feitas", "Última cobrança", "Observações",
        "Finalizado em", "Remuneração do contrato (%)", "Remuneração própria (%)", "Remuneração recebida em", "Criado em", "Atualizado em",
      ],
      d.clientes.map((c) => [
        c.id, c.nome, cpf(c.cpf), telefone(c.whatsapp), c.email, c.corretorId ? corretor.get(c.corretorId) : null, c.corretorId,
        c.modalidade ? MODALIDADE[c.modalidade] : null, ETAPA[c.etapa], reais(c.valorImovelCentavos), reais(c.valorFinanciadoCentavos),
        reais(c.valorAvaliacaoCentavos), reais(c.entradaCentavos), reais(c.fgtsCentavos), reais(c.subsidioCentavos), c.numeroContrato,
        data(c.dataAssinatura), data(c.proximaCobranca), c.intervaloCobranca, c.qtdCobrancas, dataHora(c.ultimaCobranca), c.observacoes,
        dataHora(c.finalizadoEm), c.pctContrato, c.pctProprio, data(c.remuneracaoRecebidaEm), dataHora(c.criadoEm), dataHora(c.atualizadoEm),
      ]),
    ),
    "corretores.csv": gerarCsv(
      ["ID", "Nome", "Imobiliária", "WhatsApp", "CRECI", "E-mail", "Criado em", "Atualizado em"],
      d.corretores.map((c) => [c.id, c.nome, c.imobiliaria, telefone(c.whatsapp), c.creci, c.email, dataHora(c.criadoEm), dataHora(c.atualizadoEm)]),
    ),
    "documentos.csv": gerarCsv(
      ["ID do cliente", "Cliente", "Documento", "Recebido em"],
      d.documentos.map((x) => [x.clienteId, cliente.get(x.clienteId), x.nome, data(x.recebidoEm)]),
    ),
    "historico.csv": gerarCsv(
      ["ID do cliente", "Cliente", "Tipo", "Texto", "Data"],
      d.historico.map((h) => [h.clienteId, cliente.get(h.clienteId), TIPO_HISTORICO[h.tipo], h.texto, dataHora(h.criadoEm)]),
    ),
  };
}

/** `dados-<escritorio>-<AAAA-MM-DD>.zip`: nome em minúsculas, sem acento, com hífens; o dia é o de Brasília. */
export function nomeDoZip(escritorio: string, hoje: string): string {
  const nome = escritorio.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `dados-${nome || "escritorio"}-${hoje}.zip`;
}

export const REVOGAR_EM_MS = 40_000;

/** ZIP dos arquivos; o fflate só é baixado aqui (chunk separado, fora do bundle inicial). */
export async function montarZip(arquivos: Record<string, string>): Promise<Uint8Array<ArrayBuffer>> {
  const { strToU8, zipSync } = await import("fflate");
  return zipSync(Object.fromEntries(Object.entries(arquivos).map(([nome, csv]) => [nome, strToU8(csv)])));
}

/**
 * Busca, monta e baixa o ZIP. Erro da API (ex.: 410 `retencao_encerrada`) sobe como ErroApi.
 * Os dados têm CPF, contatos e valores: só passam pela memória da aba. Nada de cache HTTP (`no-store` aqui e na
 * resposta), storage do navegador ou cache do React Query (a função não devolve nada); a URL do blob é liberada depois.
 */
export async function exportarDados(contaId: string): Promise<void> {
  const dados = esquemaExportacao.parse(await api<unknown>(`/api/contas/${contaId}/exportacao`, { cache: "no-store" }));
  const zip = await montarZip(arquivosDaExportacao(dados));
  const url = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nomeDoZip(dados.escritorio.nome, hojeBr());
  a.click();
  // revogar no mesmo instante do clique cancela o download no Safari (o FileSaver.js espera 40 s); até lá o blob fica
  // só na memória da aba, sem ir para disco nem cache
  setTimeout(() => URL.revokeObjectURL(url), REVOGAR_EM_MS);
}
