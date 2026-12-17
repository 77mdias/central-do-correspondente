import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useOutletContext } from "react-router";
import { api } from "@/api";
import { Aviso, Botao, Cartao } from "@/componentes/ui";
import { useEu } from "@/consultas";
import { ativarPush, desativarPush, type EstadoPush, estadoPush } from "@/push";
import { esquemaPreferencias, esquemaTestePush } from "@/regras/esquemas";
import type { EscritorioResumo } from "@/tipos-api";

/** Textos dos estados do push neste aparelho (DESIGN_SPEC §5.5). */
export const TEXTO_ESTADO: Record<EstadoPush, string> = {
  nao_suportado: "Este navegador não recebe notificações. Você continua recebendo o e-mail.",
  iphone_sem_app:
    "No iPhone, a notificação só funciona com o app na tela de início. Toque em Compartilhar e depois em “Adicionar à Tela de Início”. Depois abra o app por lá e ative aqui.",
  desativado: "Desativada neste aparelho.",
  ativado: "Ativada neste aparelho.",
  negado:
    "As notificações estão bloqueadas para este site. Para liberar, abra as configurações do navegador, procure Notificações e permita a Central do Correspondente.",
};

const chavePreferencias = (conta: string) => ["preferencias", conta] as const;

/** Avisos (RF-35, H5, D-45): lembrete das 8h por notificação neste aparelho e por e-mail, por membro. */
export function Avisos() {
  const escritorio = useOutletContext<EscritorioResumo>();
  const conta = escritorio.contaId;
  const eu = useEu();
  const qc = useQueryClient();
  const [estado, setEstado] = useState<EstadoPush | null>(null);
  const [erroPush, setErroPush] = useState<"ativar" | "desativar" | null>(null);
  const [confirmarDesligar, setConfirmarDesligar] = useState(false);

  const usuarioId = eu.data?.usuario.id;
  useEffect(() => {
    if (usuarioId) void estadoPush(usuarioId).then(setEstado);
  }, [usuarioId]);

  const preferencias = useQuery({
    queryKey: chavePreferencias(conta),
    queryFn: async () => esquemaPreferencias.parse(await api(`/api/contas/${conta}/preferencias`)),
  });
  const salvarEmail = useMutation({
    mutationFn: async (lembreteEmail: boolean) => esquemaPreferencias.parse(await api(`/api/contas/${conta}/preferencias`, { method: "PUT", body: { lembreteEmail } })),
    onSuccess: (r) => {
      qc.setQueryData(chavePreferencias(conta), r);
      setConfirmarDesligar(false);
    },
  });
  const ativar = useMutation({
    mutationFn: () => ativarPush(usuarioId!),
    onMutate: () => setErroPush(null),
    onSuccess: setEstado,
    onError: () => setErroPush("ativar"),
  });
  const desativar = useMutation({
    mutationFn: desativarPush,
    onMutate: () => setErroPush(null),
    // o navegador cancela mesmo com o servidor fora (desativarPush): este aparelho já não recebe
    onSettled: () => setEstado("desativado"),
    onError: () => setErroPush("desativar"),
  });
  const teste = useMutation({ mutationFn: async () => esquemaTestePush.parse(await api("/api/push/teste", { method: "POST" })) });

  const parado = !escritorio.ativa;
  const email = preferencias.data?.lembreteEmail;
  const ocupado = ativar.isPending || desativar.isPending;

  return (
    <section className="flex max-w-[40rem] flex-col gap-5">
      <div className="flex flex-col gap-1 border-b border-borda pb-5">
        <h1 className="text-2xl font-medium tracking-[-0.03em] text-texto">Lembrete das cobranças</h1>
        <p className="text-sm text-texto-2">
          Todo dia às 8h, se houver cobrança vencida ou do dia, você recebe quantas são e um link para Cobrar hoje. Em dia sem cobrança, nada chega.
        </p>
      </div>

      {parado && <Aviso>Com o escritório em modo leitura, o lembrete fica parado. Ele volta sozinho quando a assinatura estiver em dia.</Aviso>}

      <Cartao className="flex flex-col gap-3">
        <h2 className="text-base font-medium text-texto">Notificação neste aparelho</h2>
        <p className="text-sm text-texto-2" aria-live="polite">
          {estado === null ? "Conferindo…" : ativar.isPending ? "Ativando…" : TEXTO_ESTADO[estado]}
        </p>
        {erroPush === "ativar" && <Aviso tom="erro">Não conseguimos ativar agora. Tente de novo.</Aviso>}
        {erroPush === "desativar" && (
          <Aviso tom="atencao">Este aparelho já não recebe a notificação. Não conseguimos avisar o servidor agora; ele se acerta sozinho no próximo envio.</Aviso>
        )}
        <div className="flex flex-wrap gap-2">
          {estado === "desativado" && (
            <Botao carregando={ativar.isPending} disabled={ocupado} onClick={() => ativar.mutate()}>
              {erroPush === "ativar" ? "Tentar de novo" : "Ativar"}
            </Botao>
          )}
          {estado === "negado" && (
            <Botao variante="secundario" onClick={() => usuarioId && void estadoPush(usuarioId).then(setEstado)}>
              Já liberei, conferir
            </Botao>
          )}
          {estado === "ativado" && (
            <>
              <Botao variante="secundario" carregando={desativar.isPending} disabled={ocupado} onClick={() => desativar.mutate()}>
                Desativar
              </Botao>
              <Botao variante="fantasma" carregando={teste.isPending} onClick={() => teste.mutate()}>
                Enviar um teste
              </Botao>
            </>
          )}
        </div>
        {teste.isSuccess && <p className="text-sm text-texto-2">Teste enviado para {teste.data.enviados === 1 ? "1 aparelho" : `${teste.data.enviados} aparelhos`}.</p>}
        {teste.isError && <p className="text-sm text-perigo">Não foi possível enviar o teste agora. Espere um minuto e tente de novo.</p>}
      </Cartao>

      <Cartao className="flex flex-col gap-3">
        <div className="flex min-h-11 items-center justify-between gap-4">
          <label htmlFor="lembrete-email" className="text-sm text-texto">
            E-mail diário{eu.data ? ` para ${eu.data.usuario.email}` : ""}
          </label>
          <button
            id="lembrete-email"
            type="button"
            role="switch"
            aria-checked={email === true}
            disabled={email === undefined || salvarEmail.isPending}
            onClick={() => (email ? setConfirmarDesligar(true) : salvarEmail.mutate(true))}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border border-borda transition-colors duration-[120ms] disabled:opacity-60 ${email ? "bg-acento" : "bg-superficie-sutil"}`}
          >
            <span className={`inline-block size-5 rounded-full bg-texto transition-transform duration-[120ms] ${email ? "translate-x-6" : "translate-x-1"}`} />
          </button>
        </div>
        {confirmarDesligar && (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-texto-2">Sem o e-mail, só chega o aviso no celular (se estiver ativo).</p>
            <div className="flex flex-wrap gap-2">
              <Botao variante="secundario" carregando={salvarEmail.isPending} onClick={() => salvarEmail.mutate(false)}>
                Desligar o e-mail
              </Botao>
              <Botao variante="fantasma" onClick={() => setConfirmarDesligar(false)}>
                Manter
              </Botao>
            </div>
          </div>
        )}
        {salvarEmail.isError && <p className="text-sm text-perigo">Não foi possível salvar. Tente de novo.</p>}
        {preferencias.isError && <p className="text-sm text-perigo">Não foi possível carregar a preferência. Atualize a página.</p>}
      </Cartao>
    </section>
  );
}
