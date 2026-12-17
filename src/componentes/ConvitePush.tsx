import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useEu } from "@/consultas";
import { ativarPush, estadoPush } from "@/push";
import { registrar } from "@/telemetria";
import { Botao } from "./ui";

const CHAVE_DISPENSA = "cc:push-convite-dispensado-ate";
const DIAS_DISPENSA = 30;

function dispensadoAte(): number {
  try {
    return Number(localStorage.getItem(CHAVE_DISPENSA) ?? 0);
  } catch {
    return 0;
  }
}

/**
 * Convite do lembrete em Cobrar hoje (DESIGN_SPEC §5.5): só enquanto o push não está ativo neste aparelho e a pessoa
 * não dispensou nos últimos 30 dias. A permissão do navegador só é pedida depois do clique.
 */
export function ConvitePush({ contaId }: { contaId: string }) {
  const usuarioId = useEu().data?.usuario.id;
  const [mostrar, setMostrar] = useState(false);
  const [erro, setErro] = useState(false);
  const [ativando, setAtivando] = useState(false);

  useEffect(() => {
    if (!usuarioId || dispensadoAte() > Date.now()) return;
    void estadoPush(usuarioId).then((e) => {
      if (e !== "desativado") return;
      setMostrar(true);
      registrar("push_convite_exibido", { tela: "cobrar" }, contaId);
    });
  }, [contaId, usuarioId]);

  if (!mostrar) return null;
  const dispensar = () => {
    try {
      localStorage.setItem(CHAVE_DISPENSA, String(Date.now() + DIAS_DISPENSA * 86_400_000));
    } catch {
      // sem armazenamento: o convite volta na próxima visita
    }
    registrar("push_resposta", { resultado: "dispensado" }, contaId);
    setMostrar(false);
  };
  const ativar = async () => {
    setAtivando(true);
    setErro(false);
    try {
      const e = await ativarPush(usuarioId!);
      registrar("push_resposta", { resultado: e === "ativado" ? "ativado" : e === "negado" ? "negado" : "dispensado" }, contaId);
      if (e === "ativado" || e === "negado") setMostrar(false);
    } catch {
      setErro(true);
    } finally {
      setAtivando(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-borda bg-superficie p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-texto">Receba às 8h quantas cobranças há para hoje, sem abrir o app.</p>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Botao carregando={ativando} onClick={() => void ativar()}>
          Ativar aviso no celular
        </Botao>
        <Botao variante="fantasma" disabled={ativando} onClick={dispensar}>
          Agora não
        </Botao>
      </div>
      {erro && <p className="text-sm text-perigo sm:basis-full">Não conseguimos ativar agora. Tente de novo.</p>}
    </div>
  );
}

/** T-18: abriu o app pelo lembrete (`?origem=push` ou `?origem=email` no link de Cobrar hoje). Conta uma vez e limpa a URL. */
export function useLembreteAberto(contaId: string) {
  const [busca, setBusca] = useSearchParams();
  useEffect(() => {
    const origem = busca.get("origem");
    if (origem !== "push" && origem !== "email") return;
    registrar("lembrete_aberto", { canal: origem }, contaId);
    setBusca(
      (atual) => {
        const nova = new URLSearchParams(atual);
        nova.delete("origem");
        return nova;
      },
      { replace: true },
    );
  }, [busca, setBusca, contaId]);
}
