import { cn } from "@/lib/cn";

const PASSOS = ["Conta", "E-mail", "Pagamento"] as const;

/** Indicador dos 3 passos da venda (DESIGN_SPEC §5.1); no celular encolhe para "PASSO 3 DE 3 · PAGAMENTO". */
export function PassosCadastro({ atual }: { atual: 1 | 2 | 3 }) {
  return (
    <nav aria-label="Passos do cadastro" className="font-mono-tabular text-xs uppercase tracking-[0.07em] text-texto-2">
      <p className="sm:hidden">
        Passo {atual} de 3 · <span className="text-texto">{PASSOS[atual - 1]}</span>
      </p>
      <ol className="hidden items-center gap-2 sm:flex">
        {PASSOS.map((p, i) => (
          <li key={p} aria-current={i + 1 === atual ? "step" : undefined} className={cn("flex items-center gap-2", i + 1 === atual && "text-texto")}>
            {i > 0 && <span aria-hidden="true">·</span>}
            {i + 1} {p}
          </li>
        ))}
      </ol>
    </nav>
  );
}
