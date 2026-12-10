import { cn } from "@/lib/cn";
import type { EscritorioResumo } from "@/tipos-api";

/**
 * Faixa de conta (RF-73, D-33): abaixo do cabeçalho e acima do título de toda tela do escritório.
 * Não fecha, porque é estado da conta. Suspensa é erro; aguardando pagamento é atenção.
 */
export function FaixaConta({ escritorio }: { escritorio: EscritorioResumo }) {
  if (escritorio.ativa) return null;
  const suspensa = escritorio.statusAssinatura === "suspensa";
  return (
    <div
      role="status"
      className={cn(
        "border-b px-4 py-3 text-sm min-[900px]:px-8",
        suspensa ? "border-perigo bg-perigo-fundo text-perigo" : "border-borda bg-aviso-fundo text-aviso-texto",
      )}
    >
      <p className="mx-auto max-w-6xl">
        {suspensa
          ? "Conta suspensa por falta de pagamento: somente leitura até o pagamento ser confirmado."
          : "Conta aguardando liberação: por enquanto, nada pode ser cadastrado ou alterado."}
      </p>
    </div>
  );
}
