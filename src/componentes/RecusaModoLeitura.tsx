import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { recusasModoLeitura } from "@/api";
import { chaves } from "@/consultas";
import { useAssinatura } from "@/consultas-assinatura";
import type { EscritorioResumo, StatusAssinatura } from "@/tipos-api";
import { MODO_LEITURA } from "./FaixaConta";
import { Botao, classeBotao, Dialogo } from "./ui";

const MOTIVO: Partial<Record<StatusAssinatura, string>> = {
  pendente: "aguardando pagamento",
  em_atraso: "vencida",
  suspensa: "vencida",
  cancelada: "cancelada",
};

/** Texto do diálogo da recusa (DESIGN_SPEC §4): o gestor sabe o porquê; funcionária e corretor, com quem falar. */
export function textoRecusa(perfil: EscritorioResumo["perfil"], status: StatusAssinatura | undefined): string {
  if (perfil !== "gestor") return MODO_LEITURA;
  const motivo = status && MOTIVO[status];
  return motivo
    ? `Não foi possível salvar porque a assinatura está ${motivo}. O que você digitou não foi salvo.`
    : "Não foi possível salvar porque o escritório está em modo leitura. O que você digitou não foi salvo.";
}

/**
 * Diálogo da recusa de escrita por conta em modo leitura (E-06), aberto pelo erro `conta_somente_leitura` de
 * qualquer chamada da API. O formulário de origem não é tocado; a faixa se atualiza relendo `/api/eu`.
 */
export function RecusaModoLeitura({ escritorio }: { escritorio: EscritorioResumo }) {
  const [recusa, setRecusa] = useState<{ status?: StatusAssinatura } | null>(null);
  const consultas = useQueryClient();
  const gestor = escritorio.perfil === "gestor";
  const assinatura = useAssinatura(escritorio.contaId, gestor && !!recusa);

  useEffect(() => {
    const ouvir = (ev: Event) => {
      setRecusa({ status: (ev as CustomEvent<StatusAssinatura | undefined>).detail });
      // telemetria: T-12 (gravação recusada por modo leitura: perfil e tela)
      void consultas.invalidateQueries({ queryKey: chaves.eu });
    };
    recusasModoLeitura.addEventListener("recusa", ouvir);
    return () => recusasModoLeitura.removeEventListener("recusa", ouvir);
  }, [consultas]);

  const fechar = () => setRecusa(null);
  const fatura = assinatura.data?.ultimaFatura;
  const url = fatura && fatura.status !== "paga" && fatura.status !== "estornada" ? fatura.url : undefined;

  return (
    <Dialogo
      aberto={!!recusa}
      aoFechar={fechar}
      titulo="Escritório em modo leitura"
      acoes={
        gestor ? (
          <>
            {url ? (
              // link da fatura só para o gestor (P-E2) e só vindo do nosso servidor (E-05)
              <a href={url} target="_blank" rel="noopener noreferrer" onClick={fechar} className={classeBotao("primario")}>
                Pagar fatura <span aria-hidden="true">↗</span>
                <span className="sr-only"> (abre em nova aba)</span>
              </a>
            ) : (
              <Link to={`/e/${escritorio.contaId}/assinatura`} onClick={fechar} className={classeBotao("primario")}>
                Pagar fatura
              </Link>
            )}
            <Botao variante="secundario" onClick={fechar}>
              Agora não
            </Botao>
          </>
        ) : (
          <Botao onClick={fechar}>Entendi</Botao>
        )
      }
    >
      <p>{textoRecusa(escritorio.perfil, recusa?.status)}</p>
    </Dialogo>
  );
}
