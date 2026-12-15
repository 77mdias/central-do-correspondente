// Trava do deploy automático: lê no stdin a saída de `dbmate status` da produção e falha se alguma migration
// pendente apaga ou renomeia algo (a parte `migrate:up`) sem a marca `-- destrutiva: aprovada`.
// Regra: migration só acrescenta; apagar vem num PR seguinte, quando o código no ar já não usa (docs/SEGREDOS.md).
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DESTRUTIVO = /\b(drop\s+(table|column|schema|type)|truncate|rename\s+(column|to)|alter\s+column\s+\S+\s+(set\s+data\s+)?type)\b/i;
export const MARCA = "-- destrutiva: aprovada";

/** Comandos destrutivos da parte `migrate:up` (comentários ignorados). Vazio se não há nenhum ou se tem a marca. */
export function comandosDestrutivos(sql: string): string[] {
  if (sql.includes(MARCA)) return [];
  const up = sql.split(/^--\s*migrate:down/m)[0]!;
  return up
    .split("\n")
    .map((l) => l.replace(/--.*$/, "").trim())
    .filter((l) => DESTRUTIVO.test(l));
}

/** Arquivos pendentes na saída do `dbmate status` (linhas `[ ] arquivo.sql`). null se a saída não é do status. */
export function pendentes(status: string): string[] | null {
  if (!/^Pending:\s*\d+/m.test(status)) return null;
  return [...status.matchAll(/^\[ \] (\S+\.sql)$/gm)].map((m) => m[1]!);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const arquivos = pendentes(readFileSync(0, "utf8"));
  if (!arquivos) {
    console.error("saída do dbmate status não reconhecida: o banco respondeu?");
    process.exit(1);
  }
  let falhou = false;
  for (const f of arquivos) {
    const achados = comandosDestrutivos(readFileSync(`db/migrations/${f}`, "utf8"));
    for (const a of achados) console.error(`::error file=db/migrations/${f}::destrutiva sem "${MARCA}": ${a}`);
    falhou ||= achados.length > 0;
  }
  console.log(`migrations pendentes: ${arquivos.length ? arquivos.join(", ") : "nenhuma"}`);
  process.exit(falhou ? 1 : 0);
}
