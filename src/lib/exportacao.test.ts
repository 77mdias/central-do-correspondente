import { unzipSync } from "fflate";
import type { Exportacao } from "@/regras/esquemas";
import { arquivosDaExportacao, montarZip, nomeDoZip } from "./exportacao";

const CLIENTE = "11111111-1111-4111-8111-111111111111";
const CORRETOR = "22222222-2222-4222-8222-222222222222";
const vazio: Exportacao = {
  geradoEm: "2026-12-10T12:00:00Z",
  escritorio: { nome: "Silva Correspondente", statusAssinatura: "ativa", exclusaoEm: null },
  clientes: [],
  corretores: [],
  documentos: [],
  historico: [],
};
const cheio: Exportacao = {
  ...vazio,
  clientes: [
    {
      id: CLIENTE, corretorId: CORRETOR, nome: "João Ação", cpf: "01234567890", whatsapp: "11987654321", email: null, modalidade: "mcmv",
      etapa: "analise_credito", valorImovelCentavos: 35000000, valorFinanciadoCentavos: 28000050, valorAvaliacaoCentavos: null,
      entradaCentavos: null, fgtsCentavos: null, subsidioCentavos: null, numeroContrato: null, dataAssinatura: "2026-12-01",
      proximaCobranca: null, intervaloCobranca: 3, qtdCobrancas: 0, ultimaCobranca: null, observacoes: "=cmd; \"teste\"", finalizadoEm: null,
      pctContrato: 1.5, pctProprio: null, remuneracaoRecebidaEm: null, criadoEm: "2026-12-01T13:00:00Z", atualizadoEm: "2026-12-01T13:00:00Z",
    },
  ],
  corretores: [
    { id: CORRETOR, nome: "Márcia", imobiliaria: null, whatsapp: null, creci: null, email: null, criadoEm: "2026-11-01T13:00:00Z", atualizadoEm: "2026-11-01T13:00:00Z" },
  ],
  documentos: [{ clienteId: CLIENTE, tipo: "rg", nome: "RG ou CNH", recebidoEm: "2026-12-02" }],
  historico: [{ id: "33333333-3333-4333-8333-333333333333", clienteId: CLIENTE, tipo: "etapa", texto: "Etapa: Análise de crédito", criadoEm: "2026-12-02T13:00:00Z" }],
};

async function abrir(d: Exportacao) {
  const zip = unzipSync(await montarZip(arquivosDaExportacao(d)));
  for (const b of Object.values(zip)) expect([...b.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM do UTF-8
  // o TextDecoder padrão tira o BOM; aqui ele fica, para o teste ver o arquivo como o Excel vê
  return Object.fromEntries(Object.entries(zip).map(([nome, b]) => [nome, new TextDecoder("utf-8", { ignoreBOM: true }).decode(b)]));
}

test("ZIP com os quatro CSV, BOM, separador ; e acentos em UTF-8", async () => {
  const csv = await abrir(cheio);
  expect(Object.keys(csv).sort()).toEqual(["clientes.csv", "corretores.csv", "documentos.csv", "historico.csv"]);
  for (const c of Object.values(csv)) expect(c.startsWith("\uFEFF")).toBe(true);
  const [cab, cli] = csv["clientes.csv"]!.slice(1).split("\r\n");
  expect(cab!.split(";")).toContain("Valor do imóvel (R$)");
  expect(cli).toBe(
    `${CLIENTE};João Ação;012.345.678-90;(11) 98765-4321;;Márcia;${CORRETOR};Minha Casa Minha Vida;Análise de crédito;350000,00;280000,50;;;;;;01/12/2026;;3;0;;"'=cmd; ""teste""";;1,5;;;01/12/2026 10:00;01/12/2026 10:00`,
  );
  expect(csv["documentos.csv"]).toBe(`\uFEFFID do cliente;Cliente;Documento;Recebido em\r\n${CLIENTE};João Ação;RG ou CNH;02/12/2026\r\n`);
  expect(csv["historico.csv"]).toContain(`${CLIENTE};João Ação;Etapa;Etapa: Análise de crédito;02/12/2026 10:00`);
  expect(csv["corretores.csv"]).toContain(`${CORRETOR};Márcia;;;;;01/11/2026 10:00;01/11/2026 10:00`);
});

test("escritório vazio: os quatro CSV só com o cabeçalho", async () => {
  const csv = await abrir(vazio);
  expect(Object.keys(csv)).toHaveLength(4);
  for (const c of Object.values(csv)) expect(c.slice(1).split("\r\n")).toHaveLength(2); // cabeçalho + fim de linha
});

test("nome do arquivo: minúsculas, sem acento, com hífens", () => {
  expect(nomeDoZip("Silva Correspondente", "2026-12-10")).toBe("dados-silva-correspondente-2026-12-10.zip");
  expect(nomeDoZip("  Ação & Cia. Imóveis! ", "2026-12-10")).toBe("dados-acao-cia-imoveis-2026-12-10.zip");
  expect(nomeDoZip("???", "2026-12-10")).toBe("dados-escritorio-2026-12-10.zip");
});
