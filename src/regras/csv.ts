import { dataBr } from "./datas";

// CSV para o Excel em português e o Google Planilhas (ARQUITETURA §11): UTF-8 com BOM, separador `;`, vírgula decimal,
// linhas com CRLF e aspas conforme a RFC 4180. Usado pela exportação dos dados (H7) e pelo relatório de VGV (RF-57).

/** Número já formatado (dinheiro): sai como está, sem aspas nem proteção de fórmula. */
type Numero = { readonly numero: string };
export type Celula = string | number | Numero | null | undefined;

const formatoInstante = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** Centavos → reais com vírgula e duas casas ("1234,50"), sem "R$" nem milhar, para a planilha somar. */
export const reais = (centavos: number | null | undefined): Celula =>
  centavos == null ? null : { numero: (centavos / 100).toFixed(2).replace(".", ",") };

/** `AAAA-MM-DD` → `DD/MM/AAAA`, como no app. */
export const data = (dia: string | null | undefined): Celula => (dia ? dataBr(dia) : null);

/** Instante ISO → `DD/MM/AAAA HH:MM` em Brasília. */
export const dataHora = (iso: string | null | undefined): Celula => (iso ? formatoInstante.format(new Date(iso)).replace(",", "") : null);

function texto(c: Celula): string {
  if (c == null) return "";
  if (typeof c === "number") return String(c).replace(".", ",");
  if (typeof c === "object") return c.numero;
  // injeção de fórmula (CSV injection): o Excel executaria `=`, `+`, `-`, `@`, tab ou CR no início
  const s = /^[=+\-@\t\r]/.test(c) ? `'${c}` : c;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Monta o CSV: BOM, cabeçalho e linhas. Sem linhas, sai só o cabeçalho. */
export const gerarCsv = (cabecalho: readonly string[], linhas: readonly (readonly Celula[])[]): string =>
  "\uFEFF" + [cabecalho, ...linhas].map((l) => l.map(texto).join(";")).join("\r\n") + "\r\n";
