// Trava do deploy automático: lê no stdin a saída de `dbmate status` da produção e falha se alguma migration
// pendente apaga ou renomeia algo (a parte `migrate:up`) sem a marca `-- destrutiva: aprovada`.
// Regra (D-42): migration só acrescenta; apagar vem num PR seguinte, quando o código no ar já não usa.
// Evita acidente, não é controle de segurança: quem mescla também pode pôr a marca.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const MARCA = "-- destrutiva: aprovada";

// `alter table t drop y` vale como drop column (o COLUMN é opcional); drop de constraint, default e not null não apaga dado
const DESTRUTIVOS = [
  /\bdrop\s+(table|column|schema|type|view|materialized\s+view)\b/,
  /\balter\s+table\b.*\bdrop\s+(?!(constraint|default|not\s+null|identity|expression)\b)/,
  /\btruncate\b/,
  /\bdelete\s+from\b/,
  /\brename\b/,
  /\balter\s+column\s+\S+\s+(set\s+data\s+)?type\b/,
];

/** Comandos destrutivos da parte `migrate:up`. Vazio se não há nenhum ou se o arquivo tem a marca. */
export function comandosDestrutivos(sql: string): string[] {
  if (sql.includes(MARCA)) return [];
  const up = sql
    .split(/^--\s*migrate:down/m)[0]!
    .replace(/--.*$/gm, "")
    // corpo de função (`as $$...$$`): o que tem ali dentro não roda na migration. Bloco `do $$...$$` roda, então fica
    .replace(/\bas\s+\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, "as $$$$")
    .toLowerCase();
  return up
    .split(";")
    .map((c) => c.replace(/\s+/g, " ").trim())
    .filter((c) => DESTRUTIVOS.some((r) => r.test(c)));
}

/** Arquivos pendentes na saída do `dbmate status` (linhas `[ ] arquivo.sql`). null se a saída não fecha com a contagem. */
export function pendentes(status: string): string[] | null {
  const total = /^Pending:\s*(\d+)/m.exec(status);
  if (!total) return null;
  const lista = [...status.matchAll(/^\[ \] (\S+\.sql)$/gm)].map((m) => m[1]!);
  return lista.length === Number(total[1]) ? lista : null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const arquivos = pendentes(readFileSync(0, "utf8"));
  if (!arquivos) {
    console.error("::error::saída do dbmate status não reconhecida (o banco respondeu?)");
    process.exit(1);
  }
  let falhou = false;
  for (const f of arquivos) {
    const achados = comandosDestrutivos(readFileSync(`db/migrations/${f}`, "utf8"));
    for (const a of achados) console.error(`::error file=db/migrations/${f}::destrutiva sem "${MARCA}": ${a.slice(0, 200)}`);
    falhou ||= achados.length > 0;
  }
  console.log(`migrations pendentes: ${arquivos.length ? arquivos.join(", ") : "nenhuma"}`);
  process.exit(falhou ? 1 : 0);
}
