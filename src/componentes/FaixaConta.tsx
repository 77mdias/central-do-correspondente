import { useEffect } from "react";
import { Link, useLocation } from "react-router";
import { type EscritorioConta, useAssinatura } from "@/consultas-assinatura";
import { cn } from "@/lib/cn";
import { dataBr, dataCurta, diasAte, hojeBr, somarDias } from "@/regras/datas";
import { primeiraVezNaSessao, registrar } from "@/telemetria";

export const MODO_LEITURA = "A conta está em modo leitura. Fale com o gestor do escritório.";

export type Faixa = {
  tom: "info" | "atencao" | "erro";
  texto: string;
  /** Botão da faixa (só o gestor tem): ir para a Assinatura ou abrir a fatura no Asaas. */
  acao?: { rotulo: string; destino: "assinatura" | "fatura" };
};

/**
 * O que a faixa diz, por status da conta × perfil (DESIGN_SPEC §4). Os campos novos de `/api/eu` podem ainda não vir
 * (PR 2 do Backend): sem a data da fatura, o texto sai sem data; sem `ativaAte`, conta pendente que grava é cortesia.
 */
export function faixaDaConta(e: EscritorioConta, hoje: string): Faixa | null {
  const gestor = e.perfil === "gestor";
  const venc = e.faturaVencidaEm;
  const cortesia = e.ativaAte ? e.ativaAte >= hoje : e.statusAssinatura === "pendente" && e.ativa;

  if (cortesia && e.statusAssinatura !== "ativa") {
    if (!gestor || !e.ativaAte || diasAte(e.ativaAte, hoje) > 7) return null;
    return {
      tom: "info",
      texto: `Sua cortesia termina em ${dataBr(e.ativaAte)}. Ative a assinatura para continuar editando depois dessa data.`,
      acao: { rotulo: "Ativar assinatura", destino: "assinatura" },
    };
  }
  switch (e.statusAssinatura) {
    case "ativa":
      if (e.ativa && e.cancelamentoAgendado && e.acessoAte && gestor && diasAte(e.acessoAte, hoje) <= 7)
        return {
          tom: "info",
          texto: `Você cancelou a assinatura. O escritório funciona normalmente até ${dataBr(e.acessoAte)}; depois fica em modo leitura.`,
          acao: { rotulo: "Voltar a assinar", destino: "assinatura" },
        };
      if (e.ativa) return null;
      break; // ativa sem poder gravar: o período pago de um cancelamento acabou e a reconciliação ainda não passou
    case "pendente":
      return gestor
        ? {
            tom: "atencao",
            texto: "Falta pagar a assinatura para liberar o escritório. Enquanto isso, dá para olhar, mas não para cadastrar.",
            acao: { rotulo: "Pagar assinatura", destino: "assinatura" },
          }
        : { tom: "atencao", texto: MODO_LEITURA };
    case "em_atraso": {
      if (!e.ativa) break; // passou dos 7 dias antes da reconciliação mudar o status
      const limite = venc && dataCurta(somarDias(venc, 7));
      if (gestor)
        return {
          tom: "atencao",
          texto: venc
            ? `A fatura de ${dataCurta(venc)} venceu. Pague até ${limite} para o escritório não ficar em modo leitura.`
            : "A fatura da assinatura venceu. Pague em até 7 dias do vencimento para o escritório não ficar em modo leitura.",
          acao: { rotulo: "Ver fatura", destino: "fatura" },
        };
      if (e.perfil === "funcionaria")
        return {
          tom: "atencao",
          texto: venc
            ? `A assinatura do escritório está em atraso. Avise o gestor para não perder a edição em ${limite}.`
            : "A assinatura do escritório está em atraso. Avise o gestor para não perder a edição.",
        };
      return null; // corretor: não é assunto dele enquanto grava
    }
    case "suspensa":
      return gestor
        ? {
            tom: "erro",
            texto: `Escritório em modo leitura: a fatura${venc ? ` de ${dataCurta(venc)}` : ""} está vencida. Nada foi apagado. A edição volta assim que o pagamento for confirmado.`,
            acao: { rotulo: "Pagar fatura", destino: "fatura" },
          }
        : { tom: "erro", texto: MODO_LEITURA };
    case "cancelada":
      return gestor
        ? { tom: "erro", texto: "Assinatura cancelada. Seus dados continuam aqui, em modo leitura.", acao: { rotulo: "Assinar de novo", destino: "assinatura" } }
        : { tom: "erro", texto: MODO_LEITURA };
  }
  return gestor ? { tom: "erro", texto: "Escritório em modo leitura.", acao: { rotulo: "Ver assinatura", destino: "assinatura" } } : { tom: "erro", texto: MODO_LEITURA };
}

const TONS = {
  info: "border-borda bg-superficie text-texto",
  atencao: "border-borda bg-aviso-fundo text-aviso-texto",
  erro: "border-perigo bg-perigo-fundo text-perigo",
};

/**
 * Faixa de conta (RF-73, D-33): abaixo do cabeçalho e acima do título de toda tela do escritório. Não fecha.
 * A região viva existe desde o começo e fica fora do texto inicial: só uma mudança durante o uso é anunciada.
 */
export function FaixaConta({ escritorio }: { escritorio: EscritorioConta }) {
  const faixa = faixaDaConta(escritorio, hojeBr());
  const visivel = !!faixa;
  // nome da tela pela rota (/e/:contaId/clientes → "clientes"; o início é "inicio"), sem ids
  const tela = (useLocation().pathname.split("/")[3] || "inicio").replace(/[^a-z]/g, "_");
  const { contaId, statusAssinatura } = escritorio;
  useEffect(() => {
    if (visivel && primeiraVezNaSessao(`faixa:${contaId}:${statusAssinatura}`)) registrar("faixa_conta_exibida", { tela }, contaId);
  }, [visivel, contaId, statusAssinatura, tela]);
  return (
    <div aria-live={faixa?.tom === "erro" ? "assertive" : "polite"}>
      {faixa && (
        <div className={cn("border-b px-4 py-3 text-sm min-[900px]:px-8", TONS[faixa.tom])}>
          <div className="mx-auto flex max-w-[75rem] flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p>{faixa.texto}</p>
            {faixa.acao && <AcaoFaixa contaId={escritorio.contaId} acao={faixa.acao} />}
          </div>
        </div>
      )}
    </div>
  );
}

function AcaoFaixa({ contaId, acao }: { contaId: string; acao: NonNullable<Faixa["acao"]> }) {
  // a fatura vem só do nosso servidor (E-05); enquanto não chega, o botão leva para a Assinatura
  const assinatura = useAssinatura(contaId, acao.destino === "fatura");
  const url = acao.destino === "fatura" ? assinatura.data?.ultimaFatura?.url : undefined;
  // contorno na cor do tom da faixa (o secundário de sempre teria texto branco sobre o fundo de aviso)
  const classe =
    "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-current px-4 py-2.5 text-sm font-medium transition-colors duration-[120ms] hover:bg-black/20 active:translate-y-px";
  if (url)
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className={classe} onClick={() => registrar("fatura_aberta", { motivo: "atraso" }, contaId)}>
        {acao.rotulo} <span aria-hidden="true">↗</span>
        <span className="sr-only"> (abre em nova aba)</span>
      </a>
    );
  return (
    <Link to={`/e/${contaId}/assinatura`} className={classe}>
      {acao.rotulo}
    </Link>
  );
}
