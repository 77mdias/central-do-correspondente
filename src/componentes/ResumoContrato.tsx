import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { cn } from "@/lib/cn";
import { formatarReais } from "@/regras/dinheiro";
import { FORNECEDOR } from "@/regras/fornecedor";
import { type Plano, PLANOS, TERMOS_VERSAO } from "@/regras/planos";

const reais = (p: Plano) => formatarReais(PLANOS[p].precoCentavos);

/** Linha do fornecedor (venda e Assinatura). Sem os dados da P-10, só os links: nunca mostra campo vazio. */
export function LinhaFornecedor({ className }: { className?: string }) {
  return (
    <p className={cn("text-sm text-texto-2", className)}>
      {FORNECEDOR.preenchido && (
        <>
          Vendido por {FORNECEDOR.razaoSocial} · CNPJ {FORNECEDOR.cnpj} · {FORNECEDOR.emailContato} ·{" "}
        </>
      )}
      <Links />
    </p>
  );
}

function Links() {
  return (
    <>
      <Link to="/termos" className="underline underline-offset-2 hover:text-texto">
        Termos de uso
      </Link>{" "}
      ·{" "}
      <Link to="/privacidade" className="underline underline-offset-2 hover:text-texto">
        Política de privacidade
      </Link>{" "}
      (versão {TERMOS_VERSAO})
    </>
  );
}

/**
 * Resumo do contrato antes do pagamento (G-03, H3): um componente só para o texto nunca divergir entre a página de
 * venda, o cadastro e o passo de pagamento. Com `plano`, mostra o valor desse plano; sem, os dois.
 * `recolhivel`: dentro de um <details>, aberto no desktop e fechado no celular.
 */
export function ResumoContrato({ plano, recolhivel = false, className }: { plano?: Plano | null; recolhivel?: boolean; className?: string }) {
  const valor = plano
    ? `${reais(plano)} por mês (${PLANOS[plano].nome})`
    : `${reais("com_corretores")} por mês (${PLANOS.com_corretores.nome}) ou ${reais("simples")} por mês (${PLANOS.simples.nome})`;
  const lista = (
    <ul className="flex flex-col gap-1.5 text-sm text-texto-2">
      {FORNECEDOR.preenchido && (
        <li>
          <strong className="font-medium text-texto">Fornecedor:</strong> {FORNECEDOR.razaoSocial}, CNPJ {FORNECEDOR.cnpj}.
        </li>
      )}
      <li>
        <strong className="font-medium text-texto">Valor:</strong> {valor}, cobrado todo mês no mesmo dia, até você cancelar.
      </li>
      <li>
        <strong className="font-medium text-texto">Pagamento:</strong> cartão de crédito, Pix ou boleto, na página segura do Asaas.
      </li>
      <li>
        <strong className="font-medium text-texto">Cancelamento:</strong> a qualquer momento, na tela Assinatura, sem multa. Você usa até o fim do mês
        já pago.
      </li>
      <li>
        <strong className="font-medium text-texto">Desistência:</strong> até 7 dias depois do primeiro pagamento, você pode desistir e receber todo o
        valor de volta.
      </li>
      <li>
        <strong className="font-medium text-texto">Atraso:</strong> depois de 7 dias sem pagamento, o escritório fica em modo leitura até a fatura ser
        paga. Nada é apagado.
      </li>
      <li>
        <Links />
      </li>
    </ul>
  );
  const caixa = cn("rounded-lg border border-borda bg-superficie p-4", className);
  if (!recolhivel)
    return (
      <section aria-labelledby="resumo-contrato" className={cn(caixa, "flex flex-col gap-3")}>
        <h3 id="resumo-contrato" className="text-sm font-medium text-texto">
          Resumo do contrato
        </h3>
        {lista}
      </section>
    );
  return <ResumoRecolhivel caixa={caixa}>{lista}</ResumoRecolhivel>;
}

function ResumoRecolhivel({ caixa, children }: { caixa: string; children: ReactNode }) {
  // aberto por padrão no desktop, fechado no celular (DESIGN_SPEC §5.1)
  const [aberto] = useState(() => typeof matchMedia === "function" && matchMedia("(min-width: 640px)").matches);
  return (
    <details open={aberto} className={caixa}>
      <summary className="cursor-pointer text-sm font-medium text-texto">Ver resumo do contrato</summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}
