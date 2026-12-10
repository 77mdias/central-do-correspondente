import { type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, useEffect, useId, useRef } from "react";
import { Link } from "react-router";
import { cn } from "@/lib/cn";
import { LOGO } from "./logo";

// Componentes base do sistema visual (docs/DESIGN-SISTEMA.md): Host Grotesk + JetBrains Mono, separação por tom e borda fina.

type Variante = "primario" | "secundario" | "perigo" | "fantasma";
const VARIANTES: Record<Variante, string> = {
  primario: "bg-marca text-marca-texto hover:bg-marca-forte",
  secundario: "border border-borda-campo text-texto hover:bg-superficie-sutil",
  perigo: "border border-perigo text-perigo hover:bg-superficie-sutil",
  fantasma: "text-texto hover:bg-superficie-sutil",
};

/** Logo. Preto e cinza seguem a cor do texto (somem no escuro sem variante); o azul vem de --logo-azul. */
export function Marca({ className }: { className?: string }) {
  return (
    <svg viewBox={LOGO.viewBox} aria-hidden="true" className={cn("size-6 shrink-0 text-texto", className)}>
      <g transform={LOGO.transform}>
        <path fill="currentColor" d={LOGO.preto} />
        {/* 0,77 de #111 sobre branco dá o cinza #47484a da logo; sobre o escuro vira cinza-claro. */}
        <path fill="currentColor" fillOpacity={0.77} d={LOGO.cinza} />
        <path style={{ fill: "var(--logo-azul, #213fa0)" }} d={LOGO.azul} />
      </g>
    </svg>
  );
}

/** Classe do botão, para links que parecem botão (fatura do Asaas, ir para a Assinatura). */
export const classeBotao = (variante: Variante = "primario", className?: string) =>
  cn(
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors duration-[120ms] active:translate-y-px disabled:opacity-60",
    VARIANTES[variante],
    className,
  );

export function Botao({
  variante = "primario",
  carregando = false,
  className,
  children,
  disabled,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variante?: Variante; carregando?: boolean }) {
  return (
    <button
      {...p}
      disabled={disabled || carregando}
      aria-busy={carregando || undefined}
      className={classeBotao(variante, className)}
    >
      {children}
    </button>
  );
}

export function Campo({
  id,
  rotulo,
  erro,
  dica,
  className,
  ...p
}: InputHTMLAttributes<HTMLInputElement> & { id: string; rotulo: string; erro?: string; dica?: string }) {
  const descr = [erro && `${id}-erro`, dica && `${id}-dica`].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium text-texto">{rotulo}</label>
      <input
        id={id}
        {...p}
        aria-invalid={erro ? true : undefined}
        aria-describedby={descr}
        className="min-h-11 rounded-lg border border-borda-campo bg-fundo px-3 text-base text-texto transition-colors placeholder:text-texto-3 aria-invalid:border-perigo"
      />
      {dica && <p id={`${id}-dica`} className="text-sm text-texto-2">{dica}</p>}
      {erro && <p id={`${id}-erro`} className="text-sm text-perigo">{erro}</p>}
    </div>
  );
}

export function Cartao({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-lg border border-borda bg-superficie-sutil p-6", className)}>{children}</div>;
}

const TONS = {
  info: "border-borda bg-superficie text-texto",
  atencao: "border-transparent bg-aviso-fundo text-aviso-texto",
  ok: "border-transparent bg-ok-fundo text-ok-texto",
  erro: "border-perigo bg-perigo-fundo text-perigo",
};

export function Aviso({ tom = "info", children, className }: { tom?: keyof typeof TONS; children: ReactNode; className?: string }) {
  return (
    <div role={tom === "erro" ? "alert" : "status"} className={cn("rounded-lg border px-4 py-3 text-sm", TONS[tom], className)}>
      {children}
    </div>
  );
}

/** Tela de formulário centralizada (cadastro, login, convite). */
export function TelaSimples({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-4 py-10">
      <div className="flex items-center justify-between gap-3">
        <Link to="/" className="inline-flex items-center gap-2.5 text-sm font-medium tracking-tight text-texto">
          <Marca />
          <span>Central do Correspondente</span>
        </Link>
        <Link to="/" className="text-xs font-medium text-texto-2 hover:text-texto">
          Página inicial
        </Link>
      </div>
      <div className="flex flex-col gap-5 rounded-lg border border-borda bg-superficie p-6 sm:p-7">
        <h1 className="text-2xl font-medium tracking-[-0.03em] text-texto">{titulo}</h1>
        {children}
      </div>
    </main>
  );
}

const TONS_SELO = {
  ok: "bg-ok-fundo text-ok-texto",
  atencao: "bg-aviso-fundo text-aviso-texto",
  erro: "bg-perigo-fundo text-perigo",
  neutro: "bg-superficie text-texto-2",
};

/** Etiqueta de status: sempre com texto, a cor nunca diz sozinha (WCAG 1.4.1). */
export function Selo({ tom = "neutro", children }: { tom?: keyof typeof TONS_SELO; children: ReactNode }) {
  return (
    <span className={cn("font-mono-tabular inline-flex shrink-0 rounded px-2 py-0.5 text-xs uppercase tracking-[0.07em]", TONS_SELO[tom])}>
      {children}
    </span>
  );
}

/** Rótulo de seção (eyebrow) em mono, acima do título. */
export function Rotulo({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("font-mono-tabular text-xs uppercase tracking-[0.07em] text-texto-2", className)}>{children}</p>;
}

/**
 * Diálogo modal nativo (`showModal`): título ligado por `aria-labelledby`, Esc e clique fora fecham
 * (menos enquanto `enviando`) e, ao fechar, o navegador devolve o foco a quem abriu. O foco inicial vai para
 * o controle marcado com `data-foco-inicial` ou, sem ele, para o primeiro. No celular vira folha de baixo para cima.
 */
export function Dialogo({
  aberto,
  aoFechar,
  titulo,
  children,
  acoes,
  enviando = false,
}: {
  aberto: boolean;
  aoFechar: () => void;
  titulo: string;
  children: ReactNode;
  acoes: ReactNode;
  enviando?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const quemAbriu = useRef<HTMLElement | null>(null);
  const idTitulo = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberto && !d.open) {
      quemAbriu.current = document.activeElement as HTMLElement | null;
      d.showModal();
      (d.querySelector<HTMLElement>("[data-foco-inicial]") ?? d.querySelector<HTMLElement>("button, a[href], input, select, textarea"))?.focus();
    }
    if (!aberto && d.open) {
      d.close();
      // o navegador já devolve o foco ao fechar; devolvemos também, para valer em todo navegador
      quemAbriu.current?.focus();
    }
  }, [aberto]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={idTitulo}
      onCancel={(e) => {
        e.preventDefault();
        if (!enviando) aoFechar();
      }}
      onClick={(e) => e.target === ref.current && !enviando && aoFechar()}
      className="m-auto max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-borda bg-superficie p-0 text-texto backdrop:bg-black/60 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
    >
      {aberto && (
        <div className="flex flex-col gap-4 p-6">
          <h2 id={idTitulo} className="text-xl font-medium tracking-[-0.02em]">
            {titulo}
          </h2>
          <div className="flex flex-col gap-3 text-sm text-texto-2">{children}</div>
          <div className="flex flex-col gap-2 sm:flex-row-reverse">{acoes}</div>
        </div>
      )}
    </dialog>
  );
}

/** Lista ou tela sem nada ainda: título, uma frase e uma ação. */
export function EstadoVazio({ titulo, texto, acao }: { titulo: string; texto: string; acao?: ReactNode }) {
  return (
    <Cartao className="flex flex-col items-start gap-2">
      <h2 className="text-xl font-medium tracking-[-0.02em] text-texto">{titulo}</h2>
      <p className="text-sm text-texto-2">{texto}</p>
      {acao}
    </Cartao>
  );
}

/** Quando a consulta da tela falha: refaz a consulta. */
export function ErroTela({ aoTentar }: { aoTentar: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border border-perigo bg-perigo-fundo p-6">
      <p className="text-sm text-perigo">Não conseguimos carregar esta tela.</p>
      <Botao variante="secundario" onClick={aoTentar}>
        Tentar de novo
      </Botao>
    </div>
  );
}
