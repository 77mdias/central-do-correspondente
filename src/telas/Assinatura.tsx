/// <reference types="vite/client" />
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Link, useOutletContext } from "react-router";
import { api, ErroApi } from "@/api";
import { OssosFormulario } from "@/componentes/Esqueleto";
import { PassosCadastro } from "@/componentes/PassosCadastro";
import { LinhaFornecedor, ResumoContrato } from "@/componentes/ResumoContrato";
import { Aviso, Botao, Cartao, classeBotao, Dialogo, ErroTela, Rotulo, Selo } from "@/componentes/ui";
import { chaves, useEquipe } from "@/consultas";
import { type Assinatura as DadosAssinatura, chamarAssinatura, chaveAssinatura, type EscritorioConta, useAssinatura } from "@/consultas-assinatura";
import { exportarDados } from "@/lib/exportacao";
import { dataBr, diaBr, hojeBr, somarDias } from "@/regras/datas";
import { formatarReais } from "@/regras/dinheiro";
import {
  esquemaCancelado,
  esquemaDesistencia,
  esquemaFaturaUrl,
  FORMAS_PAGAMENTO,
  esquemaPlanoTrocado,
  esquemaStatusAssinatura,
} from "@/regras/esquemas";
import { FORNECEDOR } from "@/regras/fornecedor";
import { type Plano, PLANOS } from "@/regras/planos";
import { registrar } from "@/telemetria";
import type { Eu } from "@/tipos-api";
import { corpoCancelar, type EstadoTela, estadoDaTela, MOTIVOS, perdasDoSimples } from "./assinatura-regras";

const DESCRICAO: Record<Plano, string> = {
  simples: "Só o gestor entra no app; corretores ficam como cadastro",
  com_corretores: "Gestor, 1 funcionária e corretores ilimitados",
};

const SELO: Record<EstadoTela, { tom: "ok" | "atencao" | "erro" | "neutro"; texto: string }> = {
  aguardando: { tom: "atencao", texto: "Aguardando pagamento" },
  cortesia: { tom: "neutro", texto: "Cortesia" },
  ativa: { tom: "ok", texto: "Ativa" },
  em_atraso: { tom: "atencao", texto: "Em atraso" },
  suspensa: { tom: "erro", texto: "Suspensa" },
  agendado: { tom: "neutro", texto: "Cancelada" },
  cancelada: { tom: "erro", texto: "Cancelada" },
  desistencia: { tom: "neutro", texto: "Cancelada" },
};

const SELO_FATURA = {
  paga: { tom: "ok", texto: "Paga" },
  em_aberto: { tom: "atencao", texto: "Em aberto" },
  vencida: { tom: "erro", texto: "Vencida" },
  estornada: { tom: "neutro", texto: "Estornada" },
} as const;

const ERRO_ASAAS = "Não conseguimos falar com o sistema de pagamento agora. Tente de novo em alguns minutos.";
/** Erro ao pagar: termos novos sem aceite têm texto próprio (a casca já relê /api/eu e abre a tela de aceite). */
export const erroPagamento = (e: unknown) =>
  e instanceof ErroApi && e.codigo === "termos_pendentes" ? "Os termos foram atualizados. Aceite a nova versão para continuar." : ERRO_ASAAS;
const dia = (d: string | null | undefined) => (d ? dataBr(d) : "");
const outro = (p: Plano): Plano => (p === "simples" ? "com_corretores" : "simples");

/** Link para o Asaas: só com URL vinda do nosso servidor (E-05), sempre em nova aba. */
function LinkAsaas({ url, children, variante = "primario", aoAbrir }: { url: string; children: ReactNode; variante?: "primario" | "secundario"; aoAbrir?: () => void }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={aoAbrir} className={classeBotao(variante)}>
      {children} <span aria-hidden="true">↗</span>
      <span className="sr-only"> (abre em nova aba)</span>
    </a>
  );
}

/**
 * Exportar os dados do escritório (H7, DESIGN_SPEC §5.7). Fica na tela Assinatura, que é só do gestor e abre em
 * qualquer status: a rota é GET e funciona em modo leitura. T-24 e T-25 são gravados pelo servidor.
 */
export function CartaoDadosEscritorio({ contaId }: { contaId: string }) {
  const exportar = useMutation({ mutationFn: () => exportarDados(contaId) });
  const encerrada = exportar.error instanceof ErroApi && exportar.error.codigo === "retencao_encerrada";
  return (
    <Cartao className="flex flex-col items-start gap-3">
      <h2 className="text-xl font-medium tracking-[-0.02em]">Dados do escritório</h2>
      <p className="text-sm text-texto-2">
        Baixe um arquivo com clientes, corretores, documentos marcados e o histórico de cada cliente, em planilhas que abrem no Excel e no
        Google Planilhas. Os arquivos anexados não vão junto: baixe-os pela ficha de cada cliente.
      </p>
      <Botao variante="secundario" carregando={exportar.isPending} disabled={encerrada} onClick={() => exportar.mutate()} className="max-sm:w-full">
        {exportar.isPending ? "Preparando os arquivos…" : "Exportar dados do escritório"}
      </Botao>
      <div aria-live="polite" className="empty:hidden w-full">
        {exportar.isSuccess && <Aviso tom="ok">Dados baixados.</Aviso>}
        {exportar.isError && (
          <Aviso tom={encerrada ? "atencao" : "erro"}>
            {encerrada ? "O prazo para baixar os dados deste escritório terminou e eles já foram excluídos." : "Não foi possível gerar os arquivos. Tente de novo."}
          </Aviso>
        )}
      </div>
    </Cartao>
  );
}

/** Tela Assinatura do gestor (RF-72, RF-74, H3), rota `/e/:contaId/assinatura`. */
export function Assinatura() {
  return <ConteudoAssinatura escritorio={useOutletContext<EscritorioConta>()} />;
}

type Dialogos = null | "plano" | "cancelar" | "desistir" | "retomar" | "ativar";

export function ConteudoAssinatura({ escritorio }: { escritorio: EscritorioConta }) {
  const contaId = escritorio.contaId;
  const assinatura = useAssinatura(contaId);
  const consultas = useQueryClient();
  const [aviso, setAviso] = useState<ReactNode>(null);
  const [dialogo, setDialogo] = useState<Dialogos>(null);
  const atualizar = () =>
    Promise.all([consultas.invalidateQueries({ queryKey: chaveAssinatura(contaId) }), consultas.invalidateQueries({ queryKey: chaves.eu })]);
  useEffect(() => registrar("assinatura_tela_aberta", {}, contaId), [contaId]);
  const [formaAtivar, setFormaAtivar] = useState<FormaPagamento>("cartao");

  const cabecalho = (
    <div className="flex flex-col gap-4">
      <Rotulo>Assinatura</Rotulo>
      <h1 className="text-2xl font-semibold tracking-[-0.02em] min-[900px]:text-[2rem] min-[900px]:tracking-[-0.03em]">Plano e pagamento</h1>
    </div>
  );

  if (assinatura.isPending)
    return (
      <div className="flex max-w-[45rem] flex-col gap-6">
        {cabecalho}
        <Cartao>
          <OssosFormulario campos={2} />
        </Cartao>
        <Cartao>
          <OssosFormulario campos={1} />
        </Cartao>
      </div>
    );
  if (assinatura.isError)
    return (
      <div className="flex max-w-[45rem] flex-col gap-6">
        {cabecalho}
        <ErroTela aoTentar={() => void assinatura.refetch()} />
      </div>
    );

  const a = assinatura.data;
  const estado = estadoDaTela(a, escritorio, hojeBr());
  const fechar = () => setDialogo(null);
  const concluir = (mensagem: ReactNode) => {
    setDialogo(null);
    setAviso(mensagem);
    return atualizar();
  };

  return (
    <div className="flex max-w-[45rem] flex-col gap-6">
      {estado === "aguardando" && <PassosCadastro atual={3} />}
      {cabecalho}
      {/* anúncio das mudanças da tela (ativou, cancelou, trocou o plano) */}
      <div aria-live="polite">{aviso && <Aviso tom="ok">{aviso}</Aviso>}</div>

      {estado === "aguardando" ? (
        <PassoPagamento
          a={a}
          escritorio={escritorio}
          aoConfirmar={() =>
            concluir(
              <span className="flex flex-wrap items-center gap-3">
                Pronto, sua assinatura está ativa.
                <Link to={`/e/${contaId}`} className="font-medium underline underline-offset-2">
                  Começar
                </Link>
              </span>,
            )
          }
          aoTrocarPlano={() => void atualizar()}
        />
      ) : (
        <>
          <CartaoPlano a={a} estado={estado} escritorio={escritorio} abrir={setDialogo} aoAssinarDeNovo={() => void atualizar()} />
          {a.ultimaFatura && ["ativa", "em_atraso", "suspensa", "agendado"].includes(estado) && <CartaoFatura fatura={a.ultimaFatura} estado={estado} />}
          {a.podeDesistir && a.primeiroPagamentoEm && (
            <Cartao className="flex flex-col items-start gap-3">
              <h2 className="text-xl font-medium tracking-[-0.02em]">Desistir da assinatura</h2>
              <p className="text-sm text-texto-2">
                Até {dataBr(somarDias(a.primeiroPagamentoEm, 7))} você pode desistir e receber de volta os {formatarReais(a.valorCentavos)} pagos.
              </p>
              <Botao variante="secundario" onClick={() => setDialogo("desistir")}>
                Desistir e pedir o reembolso
              </Botao>
            </Cartao>
          )}
          <CartaoDadosEscritorio contaId={contaId} />
          {["ativa", "em_atraso", "suspensa"].includes(estado) && (
            <div>
              {/* fantasma em --perigo; sempre à vista, nunca escondido num menu (G-03) */}
              <button
                type="button"
                onClick={() => setDialogo("cancelar")}
                className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-medium text-perigo transition-colors duration-[120ms] hover:bg-superficie-sutil"
              >
                Cancelar assinatura
              </button>
            </div>
          )}
        </>
      )}

      <p className="text-sm text-texto-2">
        Dúvidas sobre a cobrança? Escreva para{" "}
        <a href={`mailto:${FORNECEDOR.emailContato}`} className="underline underline-offset-2">
          {FORNECEDOR.emailContato}
        </a>
        .
      </p>
      <LinhaFornecedor />

      <DialogoTrocarPlano
        aberto={dialogo === "plano"}
        contaId={contaId}
        a={a}
        aoFechar={fechar}
        aoConcluir={(plano) =>
          concluir(
            plano === "com_corretores" ? (
              <>
                Plano alterado. Você já pode convidar a equipe em{" "}
                <Link to={`/e/${contaId}/equipe`} className="font-medium underline underline-offset-2">
                  Equipe e acessos
                </Link>
                .
              </>
            ) : (
              "Plano alterado para o Simples."
            ),
          )
        }
      />
      <DialogoCancelar
        aberto={dialogo === "cancelar"}
        contaId={contaId}
        a={a}
        aoFechar={fechar}
        aoDesistir={() => setDialogo("desistir")}
        aoConcluir={(acessoAte) => concluir(`Assinatura cancelada. Você usa até ${dataBr(acessoAte)}.`)}
      />
      <DialogoDesistir
        aberto={dialogo === "desistir"}
        contaId={contaId}
        a={a}
        aoFechar={fechar}
        aoConcluir={() => concluir("Desistência registrada. O reembolso foi pedido ao Asaas.")}
      />
      <DialogoConfirmar
        aberto={dialogo === "retomar"}
        titulo="Voltar a assinar?"
        texto={`A assinatura continua como antes. A próxima fatura vence em ${a.acessoAte ? dataBr(somarDias(a.acessoAte, 1)) : "na data de sempre"}.`}
        confirmar="Voltar a assinar"
        erro="Não foi possível voltar a assinar agora. Nada mudou. Tente de novo."
        acao={() => chamarAssinatura(esquemaStatusAssinatura, `/api/contas/${contaId}/assinatura/retomar`, { method: "POST" })}
        aoFechar={fechar}
        aoConcluir={() => concluir("Pronto, a assinatura continua.")}
      />
      <DialogoConfirmar
        aberto={dialogo === "ativar"}
        titulo="Ativar a assinatura agora?"
        texto={
          escritorio.ativaAte
            ? `A primeira fatura vence em ${dataBr(somarDias(escritorio.ativaAte, 1))}, o dia seguinte ao fim da cortesia. Até lá, nada é cobrado.`
            : "A primeira fatura vence no dia seguinte ao fim da cortesia. Até lá, nada é cobrado."
        }
        confirmar="Ativar assinatura"
        erro={erroPagamento}
        acao={() => chamarAssinatura(esquemaFaturaUrl, `/api/contas/${contaId}/assinatura`, { body: { forma: formaAtivar } })}
        aoFechar={fechar}
        aoConcluir={() => concluir("Assinatura ativada. Nada é cobrado até o fim da cortesia.")}
      >
        <EscolhaForma forma={formaAtivar} aoMudar={setFormaAtivar} />
      </DialogoConfirmar>
    </div>
  );
}

type FormaPagamento = (typeof FORMAS_PAGAMENTO)[number];

/** Cartão ou Pix (D-44: sem boleto). A forma vai para a assinatura e para a fatura em aberto no Asaas. */
function EscolhaForma({ forma, aoMudar, travada = false }: { forma: FormaPagamento; aoMudar: (f: FormaPagamento) => void; travada?: boolean }) {
  const nome = useId();
  const opcoes: { valor: FormaPagamento; rotulo: string; dica: string }[] = [
    { valor: "cartao", rotulo: "Cartão de crédito", dica: "cobrado sozinho todo mês" },
    { valor: "pix", rotulo: "Pix", dica: "uma fatura com QR Code a cada mês" },
  ];
  return (
    <fieldset disabled={travada} className="flex flex-col gap-1 disabled:opacity-60">
      <legend className="mb-1 text-sm font-medium text-texto">Forma de pagamento</legend>
      {opcoes.map((o) => (
        <label key={o.valor} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-texto">
          <input type="radio" name={nome} value={o.valor} checked={forma === o.valor} onChange={() => aoMudar(o.valor)} className="size-5 accent-acento" />
          <span>
            {o.rotulo} <span className="text-texto-2">· {o.dica}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Estado A: aguardando o primeiro pagamento (é o passo 3 da venda). */
function PassoPagamento({
  a,
  escritorio,
  aoConfirmar,
  aoTrocarPlano,
}: {
  a: DadosAssinatura;
  escritorio: EscritorioConta;
  aoConfirmar: () => void;
  aoTrocarPlano: () => void;
}) {
  const contaId = escritorio.contaId;
  // sem link guardado: o pagamento sempre passa pelo pedido, que acerta a forma escolhida na fatura em aberto (D-44)
  const [url, setUrl] = useState<string | undefined>(undefined);
  const [forma, setForma] = useState<FormaPagamento>(a.ultimaFatura?.forma ?? "cartao");
  const [esperando, setEsperando] = useState(false);
  const [semConfirmacao, setSemConfirmacao] = useState("");
  useEffect(() => registrar("pagamento_passo_exibido", { plano: a.plano }, contaId), []); // eslint-disable-line react-hooks/exhaustive-deps -- uma vez por passo aberto

  // depois de abrir a fatura, lê o status no nosso servidor a cada 10 s; o TanStack para com a aba escondida
  const eu = useQuery({ queryKey: chaves.eu, queryFn: () => api<Eu>("/api/eu"), refetchInterval: esperando ? 10_000 : false });
  const status = eu.data?.escritorios.find((e) => e.contaId === contaId)?.statusAssinatura ?? escritorio.statusAssinatura;
  useEffect(() => {
    if (status !== "pendente") aoConfirmar();
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps -- só quando o status muda

  const faturaAberta = () => {
    setEsperando(true);
    // já pagou antes: é a volta depois de um cancelamento
    registrar("fatura_aberta", { motivo: a.primeiroPagamentoEm ? "reativacao" : "primeira" }, contaId);
  };
  const pagar = useMutation({
    mutationFn: () => chamarAssinatura(esquemaFaturaUrl, `/api/contas/${contaId}/assinatura`, { body: { forma } }),
    onSuccess: (r) => setUrl(r.faturaUrl),
  });
  const abrirPagamento = () => {
    // a aba abre já no clique: aberta só depois da resposta do servidor, o navegador a bloqueia como pop-up
    const aba = window.open("", "_blank");
    if (aba) {
      aba.opener = null;
      aba.document.title = "Abrindo o pagamento…";
      aba.document.body.textContent = "Abrindo a página de pagamento do Asaas…";
    }
    pagar.mutate(undefined, {
      onSuccess: (r) => {
        if (!aba || aba.closed) return; // bloqueada ou fechada: fica o link "Pagar" para clicar
        aba.location.href = r.faturaUrl;
        faturaAberta();
      },
      onError: () => aba?.close(),
    });
  };
  const conferir = useMutation({
    mutationFn: () => chamarAssinatura(esquemaStatusAssinatura, `/api/contas/${contaId}/assinatura/conferir`, { method: "POST" }),
    onSuccess: (r) => {
      registrar("ja_paguei_clicado", { resultado: r.status === "pendente" ? "pendente" : "confirmado" }, contaId);
      if (r.status === "pendente")
        setSemConfirmacao(
          "Ainda não recebemos a confirmação. Espere alguns minutos e confira de novo.",
        );
      else aoConfirmar();
    },
    onError: (e) =>
      setSemConfirmacao(e instanceof ErroApi && e.status === 429 ? "Você acabou de conferir. Espere alguns segundos e tente de novo." : "Não foi possível conferir agora. Tente de novo."),
  });
  const alvo = outro(a.plano);
  const trocar = useMutation({
    // em conta pendente não há equipe: a troca só muda o valor da fatura a gerar, sem diálogo de consequência
    mutationFn: () => chamarAssinatura(esquemaPlanoTrocado, `/api/contas/${contaId}/assinatura/plano`, { body: { plano: alvo } }),
    onSuccess: () => {
      setUrl(undefined);
      aoTrocarPlano();
    },
  });
  const valor = formatarReais(a.valorCentavos);

  return (
    <Cartao className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <h2 className="text-xl font-medium tracking-[-0.02em]">Falta pouco: pague a assinatura para liberar o escritório</h2>
        <p className="text-sm text-texto">
          Plano {PLANOS[a.plano].nome} · <span className="font-mono-tabular">{valor}</span> por mês
        </p>
      </div>
      <ResumoContrato plano={a.plano} />
      <div className="flex flex-col gap-3">
        <EscolhaForma
          forma={forma}
          travada={pagar.isPending} // a resposta em andamento vale para a forma do pedido
          aoMudar={(f) => {
            setForma(f);
            setUrl(undefined); // o link pedido valia para a outra forma
          }}
        />
        {pagar.isError && (
          <Aviso tom="erro" className="flex flex-col items-start gap-2">
            {erroPagamento(pagar.error)}
            <Botao variante="secundario" onClick={abrirPagamento}>
              Tentar de novo
            </Botao>
          </Aviso>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          {url ? (
            <LinkAsaas url={url} aoAbrir={faturaAberta}>
              Pagar {valor}
            </LinkAsaas>
          ) : (
            <Botao carregando={pagar.isPending} onClick={abrirPagamento}>
              {pagar.isPending ? "Preparando o pagamento…" : `Pagar ${valor}`}
            </Botao>
          )}
          <Botao variante="secundario" carregando={conferir.isPending} onClick={() => conferir.mutate()}>
            Já paguei
          </Botao>
        </div>
        {url && !esperando && <p className="text-sm text-texto-2">O navegador não abriu a página do Asaas sozinho. Toque em Pagar para abrir.</p>}
        <p className="text-sm text-texto-2">Pix e cartão liberam em poucos minutos.</p>
        {esperando && <Aviso tom="info">Assim que o Asaas confirmar o pagamento, esta tela muda sozinha.</Aviso>}
        {semConfirmacao && <Aviso tom="atencao">{semConfirmacao}</Aviso>}
      </div>
      <div>
        <button
          type="button"
          onClick={() => trocar.mutate()}
          disabled={trocar.isPending}
          className="min-h-11 text-sm font-medium text-acento underline underline-offset-2 disabled:opacity-60"
        >
          Trocar para o plano {PLANOS[alvo].nome} ({formatarReais(PLANOS[alvo].precoCentavos)} por mês) antes de pagar
        </button>
        {trocar.isError && <p className="text-sm text-perigo">Não foi possível trocar o plano. Nada mudou. Tente de novo.</p>}
      </div>
    </Cartao>
  );
}

function CartaoPlano({
  a,
  estado,
  escritorio,
  abrir,
  aoAssinarDeNovo,
}: {
  a: DadosAssinatura;
  estado: EstadoTela;
  escritorio: EscritorioConta;
  abrir: (d: Dialogos) => void;
  aoAssinarDeNovo: () => void;
}) {
  const assinarDeNovo = useMutation({
    // a forma se acerta no passo de pagamento, que aparece logo depois (pendente)
    mutationFn: () => chamarAssinatura(esquemaFaturaUrl, `/api/contas/${escritorio.contaId}/assinatura`, { body: { forma: "cartao" } }),
    onSuccess: aoAssinarDeNovo, // a conta volta a pendente: a tela vai para o passo de pagamento
  });
  const selo = SELO[estado];
  const venc = a.ultimaFatura?.vencimento;
  const dados = escritorio.exclusaoEm ? `até ${dataBr(escritorio.exclusaoEm)}` : "por 90 dias";
  const reembolso = a.estorno?.url;

  const situacao: Record<EstadoTela, ReactNode> = {
    aguardando: null,
    ativa: a.proximoVencimento && `Próximo vencimento: ${dataBr(a.proximoVencimento)}`,
    cortesia: `Cortesia${escritorio.ativaAte ? ` até ${dataBr(escritorio.ativaAte)}` : ""}. Depois dessa data, o escritório precisa de uma assinatura para continuar editando.`,
    em_atraso: venc && `Venceu em ${dataBr(venc)}. Pague até ${dataBr(somarDias(venc, 7))} para não ficar em modo leitura.`,
    suspensa: `O escritório está em modo leitura${venc ? ` desde ${dataBr(somarDias(venc, 8))}` : ""}. Nada foi apagado.`,
    agendado: `Você cancelou em ${a.canceladaEm ? dataBr(diaBr(a.canceladaEm)) : ""}. O escritório funciona normalmente até ${dia(a.acessoAte)}; depois fica em modo leitura.`,
    cancelada: `Sua assinatura terminou${a.acessoAte ? ` em ${dataBr(a.acessoAte)}` : ""}. Os dados continuam aqui, em modo leitura, ${dados}. Antes disso, baixe todos os dados do escritório.`,
    desistencia: (
      <>
        Você desistiu da assinatura em {a.canceladaEm ? dataBr(diaBr(a.canceladaEm)) : ""}. O reembolso de {formatarReais(a.valorCentavos)} foi pedido ao
        Asaas{" "}
        {reembolso
          ? "e o próprio Asaas vai pedir a conta para a devolução."
          : "e volta pelo mesmo meio de pagamento: no cartão, aparece no extrato em até 10 dias úteis; no Pix, volta na hora."}
        {a.estorno?.status === "estornado" && " O reembolso já foi feito."}
        {a.estorno?.status === "recusado" && " O Asaas recusou o reembolso; fale com o suporte."}
      </>
    ),
  };

  return (
    <Cartao className="flex flex-col items-start gap-3">
      <div className="flex w-full flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-medium tracking-[-0.02em]">{PLANOS[a.plano].nome}</h2>
        <Selo tom={selo.tom}>{selo.texto}</Selo>
      </div>
      <p className="font-mono-tabular text-sm text-texto">{formatarReais(a.valorCentavos)} por mês</p>
      <p className="text-sm text-texto-2">{DESCRICAO[a.plano]}</p>
      {situacao[estado] && <p className="text-sm text-texto">{situacao[estado]}</p>}

      <div className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
        {(estado === "em_atraso" || estado === "suspensa") && a.ultimaFatura && (
          <LinkAsaas url={a.ultimaFatura.url} aoAbrir={() => registrar("fatura_aberta", { motivo: "atraso" }, escritorio.contaId)}>
            Pagar fatura
          </LinkAsaas>
        )}
        {reembolso && estado === "desistencia" && (
          <LinkAsaas url={reembolso} variante="secundario">
            Informar a conta da devolução
          </LinkAsaas>
        )}
        {estado === "cortesia" && <Botao onClick={() => abrir("ativar")}>Ativar assinatura agora</Botao>}
        {estado === "agendado" && <Botao onClick={() => abrir("retomar")}>Voltar a assinar</Botao>}
        {estado === "cancelada" && (
          <Botao carregando={assinarDeNovo.isPending} onClick={() => assinarDeNovo.mutate()}>
            Assinar de novo
          </Botao>
        )}
        {["ativa", "em_atraso", "suspensa"].includes(estado) && (
          <div className="flex flex-col gap-1.5">
            <Botao variante="secundario" disabled={estado === "suspensa"} aria-describedby={estado === "suspensa" ? "plano-dica" : undefined} onClick={() => abrir("plano")}>
              Trocar para o {PLANOS[outro(a.plano)].nome}
            </Botao>
            {estado === "suspensa" && (
              <p id="plano-dica" className="text-sm text-texto-3">
                Regularize a fatura para trocar de plano.
              </p>
            )}
          </div>
        )}
      </div>
      {assinarDeNovo.isError && <Aviso tom="erro">{erroPagamento(assinarDeNovo.error)}</Aviso>}
    </Cartao>
  );
}

function CartaoFatura({ fatura, estado }: { fatura: NonNullable<DadosAssinatura["ultimaFatura"]>; estado: EstadoTela }) {
  const selo = SELO_FATURA[fatura.status];
  return (
    <Cartao className="flex flex-col items-start gap-3">
      <h2 className="text-xl font-medium tracking-[-0.02em]">Última fatura</h2>
      <p className="flex flex-wrap items-center gap-2 text-sm text-texto">
        <span className="font-mono-tabular">
          {dataBr(fatura.vencimento)} · {formatarReais(fatura.valorCentavos)}
        </span>
        <Selo tom={selo.tom}>{selo.texto}</Selo>
      </p>
      {/* em atraso e suspensa, o "Pagar fatura" do cartão do plano já abre a mesma fatura */}
      {estado !== "em_atraso" && estado !== "suspensa" && (
        <LinkAsaas url={fatura.url} variante="secundario">
          Ver fatura
        </LinkAsaas>
      )}
    </Cartao>
  );
}

export function DialogoTrocarPlano({
  aberto,
  contaId,
  a,
  aoFechar,
  aoConcluir,
}: {
  aberto: boolean;
  contaId: string;
  a: DadosAssinatura;
  aoFechar: () => void;
  aoConcluir: (plano: Plano) => void;
}) {
  const alvo = outro(a.plano);
  const trocar = useMutation({
    mutationFn: () => chamarAssinatura(esquemaPlanoTrocado, `/api/contas/${contaId}/assinatura/plano`, { body: { plano: alvo } }),
    onSuccess: (r) => aoConcluir(r.plano),
  });
  const fechar = () => {
    trocar.reset();
    aoFechar();
  };
  const vencimento = a.proximoVencimento ? `, em ${dataBr(a.proximoVencimento)}` : "";
  const paraSimples = alvo === "simples";
  return (
    <Dialogo
      aberto={aberto}
      aoFechar={fechar}
      enviando={trocar.isPending}
      titulo={`Mudar para o ${PLANOS[alvo].nome}?`}
      acoes={
        <>
          <Botao variante={paraSimples ? "perigo" : "primario"} carregando={trocar.isPending} onClick={() => trocar.mutate()}>
            {trocar.isPending ? "Mudando…" : paraSimples ? "Mudar e tirar os acessos" : "Mudar plano"}
          </Botao>
          <Botao variante="secundario" data-foco-inicial={paraSimples || undefined} disabled={trocar.isPending} onClick={fechar}>
            Cancelar
          </Botao>
        </>
      }
    >
      {paraSimples ? (
        <>
          <p>No Simples, só você entra no app. Ao confirmar, perdem o acesso na hora:</p>
          {aberto && <PerdasDoSimples contaId={contaId} />}
          <p>
            Nada é apagado: o histórico deles continua nas fichas. O valor passa a ser {formatarReais(PLANOS.simples.precoCentavos)} a partir da próxima
            fatura, sem devolução da diferença deste mês.
          </p>
        </>
      ) : (
        <p>
          A funcionária e os corretores podem ser convidados assim que você confirmar. O valor passa a ser{" "}
          {formatarReais(PLANOS.com_corretores.precoCentavos)} a partir da próxima fatura{vencimento}. A fatura atual não muda.
        </p>
      )}
      {trocar.isError && <Aviso tom="erro">Não foi possível trocar o plano. Nada mudou. Tente de novo.</Aviso>}
    </Dialogo>
  );
}

function PerdasDoSimples({ contaId }: { contaId: string }) {
  const equipe = useEquipe(contaId);
  if (!equipe.data) return <p className="text-texto-3">Carregando quem tem acesso…</p>;
  const perdas = perdasDoSimples(equipe.data);
  if (!perdas.length) return <p className="text-texto">Ninguém além de você tem acesso hoje.</p>;
  return (
    <ul className="list-disc pl-5 text-texto">
      {perdas.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  );
}

export function DialogoCancelar({
  aberto,
  contaId,
  a,
  aoFechar,
  aoDesistir,
  aoConcluir,
}: {
  aberto: boolean;
  contaId: string;
  a: DadosAssinatura;
  aoFechar: () => void;
  aoDesistir: () => void;
  aoConcluir: (acessoAte: string) => void;
}) {
  const [motivo, setMotivo] = useState<string | null>(null); // null: nada marcado (a pergunta é opcional)
  const cancelar = useMutation({
    mutationFn: () => chamarAssinatura(esquemaCancelado, `/api/contas/${contaId}/assinatura/cancelar`, { body: corpoCancelar(motivo ?? "") }),
    onSuccess: (r) => aoConcluir(r.acessoAte),
  });
  const fechar = () => {
    cancelar.reset();
    setMotivo(null);
    aoFechar();
  };
  const fim = a.proximoVencimento ? dataBr(somarDias(a.proximoVencimento, -1)) : null;
  useEffect(() => {
    if (aberto) registrar("cancelar_dialogo_aberto", {}, contaId);
  }, [aberto, contaId]);
  return (
    <Dialogo
      aberto={aberto}
      aoFechar={fechar}
      enviando={cancelar.isPending}
      titulo="Cancelar a assinatura?"
      acoes={
        <>
          <Botao variante="perigo" carregando={cancelar.isPending} onClick={() => cancelar.mutate()}>
            {cancelar.isPending ? "Cancelando…" : "Cancelar assinatura"}
          </Botao>
          <Botao variante="secundario" data-foco-inicial disabled={cancelar.isPending} onClick={fechar}>
            Manter assinatura
          </Botao>
        </>
      }
    >
      {a.podeDesistir && (
        <p className="text-texto">
          Você ainda pode desistir e receber de volta os {formatarReais(a.valorCentavos)} pagos.{" "}
          <button
            type="button"
            onClick={() => {
              cancelar.reset();
              aoDesistir();
            }}
            className="font-medium text-acento underline underline-offset-2"
          >
            Desistir com reembolso
          </button>
        </p>
      )}
      <p>
        Não geramos mais faturas. O escritório funciona normalmente{fim ? ` até ${fim}, o fim do mês já pago` : " até o fim do mês já pago"}. Depois disso,
        fica em modo leitura: ninguém cadastra nem altera nada, mas os dados continuam aqui por 90 dias. Não há multa.
      </p>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-medium text-texto">Quer contar por que está cancelando? (opcional)</legend>
        {MOTIVOS.map((m) => (
          <label key={m.rotulo} className="flex min-h-11 cursor-pointer items-center gap-3 text-texto">
            <input type="radio" name="motivo" value={m.valor} checked={motivo === m.valor} onChange={() => setMotivo(m.valor)} className="size-5 accent-acento" />
            {m.rotulo}
          </label>
        ))}
      </fieldset>
      {cancelar.isError && <Aviso tom="erro">Não foi possível cancelar agora. Nada mudou. Tente de novo ou fale com o suporte.</Aviso>}
    </Dialogo>
  );
}

export function DialogoDesistir({
  aberto,
  contaId,
  a,
  aoFechar,
  aoConcluir,
}: {
  aberto: boolean;
  contaId: string;
  a: DadosAssinatura;
  aoFechar: () => void;
  aoConcluir: () => void;
}) {
  const desistir = useMutation({
    mutationFn: () => chamarAssinatura(esquemaDesistencia, `/api/contas/${contaId}/assinatura/desistir`, { method: "POST" }),
    onSuccess: aoConcluir,
  });
  const fechar = () => {
    desistir.reset();
    aoFechar();
  };
  const valor = formatarReais(a.valorCentavos);
  return (
    <Dialogo
      aberto={aberto}
      aoFechar={fechar}
      enviando={desistir.isPending}
      titulo="Desistir da assinatura?"
      acoes={
        <>
          <Botao variante="perigo" carregando={desistir.isPending} onClick={() => desistir.mutate()}>
            {desistir.isPending ? "Registrando…" : "Desistir e pedir o reembolso"}
          </Botao>
          <Botao variante="secundario" data-foco-inicial disabled={desistir.isPending} onClick={fechar}>
            Voltar
          </Botao>
        </>
      }
    >
      <p>
        A assinatura é cancelada agora e devolvemos os {valor} pagos: pelo mesmo meio de pagamento (cartão ou
        Pix). O escritório fica em modo leitura a partir de agora; os dados continuam aqui por 90 dias.
      </p>
      {desistir.isError && <Aviso tom="erro">Não foi possível registrar a desistência agora. Nada mudou. Tente de novo ou fale com o suporte.</Aviso>}
    </Dialogo>
  );
}

/** Confirmação simples (voltar a assinar, ativar na cortesia): um texto, confirmar e cancelar. */
function DialogoConfirmar<T>({
  aberto,
  titulo,
  texto,
  confirmar,
  erro,
  acao,
  aoFechar,
  aoConcluir,
  children,
}: {
  aberto: boolean;
  titulo: string;
  texto: string;
  confirmar: string;
  children?: ReactNode;
  /** Texto do erro, fixo ou a partir do erro da API. */
  erro: string | ((e: unknown) => string);
  acao: () => Promise<T>;
  aoFechar: () => void;
  aoConcluir: () => void;
}) {
  const m = useMutation({ mutationFn: acao, onSuccess: aoConcluir });
  const fechar = () => {
    m.reset();
    aoFechar();
  };
  return (
    <Dialogo
      aberto={aberto}
      aoFechar={fechar}
      enviando={m.isPending}
      titulo={titulo}
      acoes={
        <>
          <Botao carregando={m.isPending} onClick={() => m.mutate()}>
            {confirmar}
          </Botao>
          <Botao variante="secundario" disabled={m.isPending} onClick={fechar}>
            Cancelar
          </Botao>
        </>
      }
    >
      <p>{texto}</p>
      {children}
      {m.isError && <Aviso tom="erro">{typeof erro === "function" ? erro(m.error) : erro}</Aviso>}
    </Dialogo>
  );
}
