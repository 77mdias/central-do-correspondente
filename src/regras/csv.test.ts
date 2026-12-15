import { data, dataHora, gerarCsv, reais } from "./csv";

const linha = (...c: Parameters<typeof gerarCsv>[1][number]) => gerarCsv(["x"], [c]).slice(1).split("\r\n")[1];

test("BOM, separador ; e CRLF; sem linhas sai só o cabeçalho", () => {
  expect(gerarCsv(["Nome", "Etapa"], [["Ana", "Cadastro"]])).toBe("\uFEFFNome;Etapa\r\nAna;Cadastro\r\n");
  expect(gerarCsv(["Nome", "Etapa"], [])).toBe("\uFEFFNome;Etapa\r\n");
});

test("aspas da RFC 4180 só quando precisa: ;, aspas e quebra de linha", () => {
  expect(linha("sem nada")).toBe("sem nada");
  expect(linha("a;b")).toBe('"a;b"');
  expect(linha('disse "oi"')).toBe('"disse ""oi"""');
  expect(gerarCsv(["x"], [["linha 1\nlinha 2"]])).toBe('\uFEFFx\r\n"linha 1\nlinha 2"\r\n');
  expect(gerarCsv(["x"], [["a\r\nb"]])).toBe('\uFEFFx\r\n"a\r\nb"\r\n');
  expect(linha("vírgula, ponto.")).toBe("vírgula, ponto.");
});

test("injeção de fórmula: texto que começa com = + - @ tab ou CR ganha um ' na frente", () => {
  expect(linha("=HYPERLINK(\"http://x\")")).toBe(`"'=HYPERLINK(""http://x"")"`);
  expect(linha("+5511")).toBe("'+5511");
  expect(linha("-2+3")).toBe("'-2+3");
  expect(linha("@SOMA(A1)")).toBe("'@SOMA(A1)");
  expect(linha("\t=1")).toBe("'\t=1");
  expect(linha("\r=1")).toBe(`"'\r=1"`);
  expect(linha("a=b")).toBe("a=b");
});

test("números com vírgula decimal e sem proteção; dinheiro em reais com duas casas", () => {
  expect(linha(1.5)).toBe("1,5");
  expect(linha(-3)).toBe("-3");
  expect(linha(reais(123456))).toBe("1234,56");
  expect(linha(reais(-500))).toBe("-5,00");
  expect(linha(reais(0))).toBe("0,00");
  expect(linha(reais(null), null, undefined)).toBe(";;");
});

test("datas no formato do app; instantes em Brasília", () => {
  expect(linha(data("2026-12-10"))).toBe("10/12/2026");
  expect(linha(data(null))).toBe("");
  // 02:30 UTC do dia 11 ainda é dia 10 em Brasília
  expect(linha(dataHora("2026-12-11T02:30:00Z"))).toBe("10/12/2026 23:30");
});
