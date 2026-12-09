// Contraste WCAG 2.1 dos pares de tokens (docs/DESIGN-SISTEMA.md), lido do :root de src/index.css.
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
const raiz = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
const token = (nome: string) => {
  const v = new RegExp(`--${nome}:\\s*(#[0-9a-f]{6});`, "i").exec(raiz)?.[1];
  if (!v) throw new Error(`token --${nome} sem cor hex no :root`);
  return v;
};

const luminancia = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const razao = (a: string, b: string) => {
  const [l1, l2] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (l1! + 0.05) / (l2! + 0.05);
};

const FUNDOS = ["fundo", "superficie", "superficie-sutil"];
const TEXTO = 4.5;
const CONTROLE = 3;
const PARES: [frente: string, fundo: string, minimo: number][] = [
  ...["texto", "texto-2", "texto-3", "acento", "perigo"].flatMap((t) => FUNDOS.map((f) => [t, f, TEXTO] as [string, string, number])),
  ...FUNDOS.map((f) => ["borda-campo", f, CONTROLE] as [string, string, number]),
  ...FUNDOS.map((f) => ["foco", f, CONTROLE] as [string, string, number]),
  ["marca-texto", "marca", TEXTO],
  ["faixa-texto", "faixa", TEXTO],
  ["perigo", "perigo-fundo", TEXTO],
  ["aviso-texto", "aviso-fundo", TEXTO],
  ["ok-texto", "ok-fundo", TEXTO],
];

test("razão de contraste confere com valores conhecidos", () => {
  expect(razao("#ffffff", "#000000")).toBeCloseTo(21, 5);
  expect(razao("#7c7c7c", "#1e1e1e")).toBeCloseTo(3.99, 2); // texto apagado original, trocado por --texto-3
  expect(razao("#ffffff", "#6798ff")).toBeCloseTo(2.8, 2); // texto branco na faixa: por isso o texto dela é escuro
});

test.each(PARES)("--%s sobre --%s ≥ %s:1", (frente, fundo, minimo) => {
  expect(razao(token(frente), token(fundo))).toBeGreaterThanOrEqual(minimo);
});
