import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useState } from "react";
import { Link, Navigate } from "react-router";
import { z } from "zod";
import { api, ErroApi } from "@/api";
import { Carregando, OssosLista } from "@/componentes/Esqueleto";
import { Aviso, Botao, classeBotao, Dialogo, ErroTela, EstadoVazio, Marca, Rotulo, Selo } from "@/componentes/ui";
import { useEu } from "@/consultas";
import { dataBr, diaBr, hojeBr, somarDias } from "@/regras/datas";
import { esquemaContasSistema } from "@/regras/esquemas";
import { type Plano, PLANOS } from "@/regras/planos";
import type { StatusAssinatura } from "@/tipos-api";
import { TermosAtualizados } from "./TermosAtualizados";

/**
 * `contagemCortesia` chega com o PR 3 (ARQUITETURA §7.4); até lá é opcional aqui e a contagem do botão some.
 * Sem o `extend`, o `parse` do esquema atual descartaria o campo.
 */
const esquemaLista = esquemaContasSistema.extend({ contagemCortesia: z.int().min(0).optional() });
type ContaSistema = z.infer<typeof esquemaLista>["contas"][number];

/**
 * Rotas `/sistema/*` (RF-68, DESIGN_SPEC §5.4). Quem não é `adminSistema`, com ou sem sessão, volta para `/` como numa
 * rota inexistente: a tela não diz que o painel existe. A recusa de verdade é do servidor (`/api/sistema/*`).
 */
export function SoAdmin({ children }: { children: ReactNode }) {
  const eu = useEu();
  if (eu.isPending) return <Carregando casca="app" />;
  if (!eu.data?.usuario.adminSistema) return <Navigate to="/" replace />;
  if (eu.data.termosPendentes) return <TermosAtualizados />;
  return (
    <div className="min-h-dvh">
      <header className="flex h-14 items-center justify-between gap-3 border-b border-borda bg-superficie px-4 min-[900px]:px-8">
        <Link to="/" className="inline-flex min-w-0 items-center gap-2.5 text-sm font-medium tracking-tight text-texto">
          <Marca />
          <span className="truncate">Central do Correspondente</span>
        </Link>
        <Link to="/" className={classeBotao("secundario")}>
          Voltar
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-[75rem] flex-col gap-6 p-4 min-[900px]:p-8">{children}</main>
    </div>
  );
}

const FILTROS: { status: StatusAssinatura | null; rotulo: string }[] = [
  { status: null, rotulo: "Todas" },
  { status: "pendente", rotulo: "Aguardando" },
  { status: "ativa", rotulo: "Ativas" },
  { status: "em_atraso", rotulo: "Em atraso" },
  { status: "suspensa", rotulo: "Suspensas" },
  { status: "cancelada", rotulo: "Canceladas" },
];

const SELO: Record<StatusAssinatura, { tom: "ok" | "atencao" | "erro" | "neutro"; texto: string }> = {
  pendente: { tom: "atencao", texto: "Aguardando" },
  ativa: { tom: "ok", texto: "Ativa" },
  em_atraso: { tom: "atencao", texto: "Em atraso" },
  suspensa: { tom: "erro", texto: "Suspensa" },
  cancelada: { tom: "neutro", texto: "Cancelada" },
};

const emCortesia = (c: ContaSistema, hoje: string) => !!c.ativaAte && c.ativaAte >= hoje;
const seloDa = (c: ContaSistema, hoje: string) => (emCortesia(c, hoje) ? { tom: "neutro" as const, texto: "Cortesia" } : SELO[c.status]);

/** Os que pedem atenção primeiro (em atraso, suspensa, aguardando); conta em cortesia grava, então não pede. */
const PESO: Partial<Record<StatusAssinatura, number>> = { em_atraso: 0, suspensa: 1, pendente: 2 };
export function ordenar(contas: ContaSistema[], hoje: string): ContaSistema[] {
  const peso = (c: ContaSistema) => (emCortesia(c, hoje) ? 3 : (PESO[c.status] ?? 3));
  return [...contas].sort((a, b) => peso(a) - peso(b) || b.criadaEm.localeCompare(a.criadaEm));
}

const chaveContas = ["sistema", "contas"] as const;

export function PainelSistema() {
  const [status, setStatus] = useState<StatusAssinatura | null>(null);
  // cortesia não é status: filtro à parte, que se combina com o status e a busca
  const [cortesia, setCortesia] = useState(false);
  const [texto, setTexto] = useState("");
  const [busca, setBusca] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  // diálogo: a conta fica guardada ao fechar (o Dialogo devolve o foco) e `aberturas` zera o formulário a cada abertura
  const [alvo, setAlvo] = useState<ContaSistema | null>(null);
  const [aberto, setAberto] = useState(false);
  const [aberturas, setAberturas] = useState(0);
  const idFiltros = useId();
  const consultas = useQueryClient();

  useEffect(() => {
    const t = setTimeout(() => setBusca(texto.trim()), 300);
    return () => clearTimeout(t);
  }, [texto]);

  const contas = useQuery({
    queryKey: [...chaveContas, { status, cortesia, busca }],
    queryFn: async () => {
      const p = new URLSearchParams();
      if (busca) p.set("busca", busca);
      if (status) p.set("status", status);
      if (cortesia) p.set("cortesia", "true");
      const qs = p.toString();
      return esquemaLista.parse(await api<unknown>(`/api/sistema/contas${qs ? `?${qs}` : ""}`));
    },
    placeholderData: keepPreviousData,
  });

  const hoje = hojeBr();
  const contagem = contas.data?.contagem;
  const contagemCortesia = contas.data?.contagemCortesia;
  const total = contagem ? Object.values(contagem).reduce((a, n) => a + n, 0) : 0;
  const atual = FILTROS.findIndex((f) => f.status === status);
  const idAba = (i: number) => `${idFiltros}-${i}`;

  // tablist: setas, Home e End movem a seleção e o foco (padrão de abas da WAI-ARIA, ativação automática)
  const teclas = (e: KeyboardEvent) => {
    const n = FILTROS.length;
    const prox = { ArrowRight: (atual + 1) % n, ArrowLeft: (atual - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (prox === undefined) return;
    e.preventDefault();
    setStatus(FILTROS[prox]!.status);
    document.getElementById(idAba(prox))?.focus();
  };

  const abrir = (c: ContaSistema) => {
    setAlvo(c);
    setAberturas((n) => n + 1);
    setAberto(true);
  };

  let conteudo: ReactNode;
  if (contas.isPending) conteudo = <OssosLista linhas={6} />;
  else if (contas.isError && !contas.data) conteudo = <ErroTela aoTentar={() => void contas.refetch()} />;
  else if (contas.data.contas.length === 0)
    conteudo = busca ? (
      <EstadoVazio titulo={`Nada encontrado para "${busca}".`} texto="Confira o nome do escritório." />
    ) : status || cortesia ? (
      <EstadoVazio
        titulo={status ? "Nenhum escritório com este status." : "Nenhum escritório em cortesia."}
        texto="Os outros filtros podem ter escritórios."
        acao={
          <Botao
            variante="secundario"
            onClick={() => {
              setStatus(null);
              setCortesia(false);
            }}
          >
            Ver todos
          </Botao>
        }
      />
    ) : (
      <EstadoVazio titulo="Nenhum escritório cadastrado ainda." texto="Os escritórios aparecem aqui assim que se cadastram." />
    );
  else conteudo = <ListaContas contas={ordenar(contas.data.contas, hoje)} hoje={hoje} aoCortesia={abrir} />;

  const cabecalho = (
    <div className="flex flex-col gap-4">
      <Rotulo>Sistema</Rotulo>
      <h1 className="text-2xl font-semibold tracking-[-0.02em] min-[900px]:text-[2rem] min-[900px]:tracking-[-0.03em]">Contas</h1>
    </div>
  );

  // 403 de /api/sistema/* para sessão sem o segundo fator conferido (ARQUITETURA §4): nem busca nem filtros
  if (contas.error instanceof ErroApi && contas.error.codigo === "segundo_fator_pendente")
    return (
      <>
        {cabecalho}
        <EstadoVazio
          titulo="Confirme o segundo fator para abrir o painel."
          texto="O painel do sistema pede o código de um aplicativo autenticador, além da senha."
          acao={<Link to="/sistema/segundo-fator" className={classeBotao()}>Confirmar o segundo fator</Link>}
        />
      </>
    );

  return (
    <>
      {cabecalho}
      <div aria-live="polite">{aviso && <Aviso tom="ok">{aviso}</Aviso>}</div>

      <div className="flex flex-col gap-4">
        <div className="flex max-w-sm flex-col gap-1.5">
          <label htmlFor="busca-sistema" className="text-sm font-medium text-texto">Buscar escritório</label>
          <input
            id="busca-sistema"
            type="search"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Nome do escritório"
            className="min-h-11 rounded-lg border border-borda-campo bg-fundo px-3 text-base text-texto placeholder:text-texto-3"
          />
        </div>
        {/* os filtros rolam dentro do próprio bloco no celular; a página não rola de lado */}
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          <div role="tablist" aria-label="Filtrar por status" onKeyDown={teclas} className="flex gap-2 sm:flex-wrap">
            {FILTROS.map((f, i) => {
              const n = f.status ? (contagem?.[f.status] ?? 0) : total;
              const sel = i === atual;
              return (
                <button
                  key={f.rotulo}
                  id={idAba(i)}
                  type="button"
                  role="tab"
                  aria-selected={sel}
                  tabIndex={sel ? 0 : -1}
                  onClick={() => setStatus(f.status)}
                  className={classeBotao(sel ? "primario" : "secundario", "shrink-0")}
                >
                  {f.rotulo}
                  {contagem && <span className="font-mono-tabular text-xs">{n}</span>}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-pressed={cortesia}
            onClick={() => setCortesia((c) => !c)}
            className={classeBotao(cortesia ? "primario" : "secundario", "shrink-0")}
          >
            Cortesia
            {contagemCortesia !== undefined && <span className="font-mono-tabular text-xs">{contagemCortesia}</span>}
          </button>
        </div>
      </div>

      <div role="tabpanel" aria-labelledby={idAba(atual)} aria-busy={contas.isFetching || undefined}>
        {conteudo}
      </div>

      {alvo && (
        <DialogoCortesia
          key={aberturas}
          conta={alvo}
          aberto={aberto}
          aoFechar={() => setAberto(false)}
          aoConcluir={async (mensagem) => {
            setAberto(false);
            setAviso(mensagem);
            await consultas.invalidateQueries({ queryKey: chaveContas });
          }}
        />
      )}
    </>
  );
}

const traco = (s: string | null) => s || "—";

function ListaContas({ contas, hoje, aoCortesia }: { contas: ContaSistema[]; hoje: string; aoCortesia: (c: ContaSistema) => void }) {
  const botao = (c: ContaSistema) => (
    <Botao variante="secundario" aria-label={`Cortesia para ${c.nomeEscritorio}`} onClick={() => aoCortesia(c)}>
      Cortesia
    </Botao>
  );
  return (
    <>
      {/* celular: cada conta vira cartão */}
      <ul className="flex flex-col gap-2 sm:hidden">
        {contas.map((c) => {
          const selo = seloDa(c, hoje);
          return (
            <li key={c.id} className="flex flex-col gap-3 rounded-lg border border-borda bg-superficie p-4">
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0 break-words font-medium text-texto">{c.nomeEscritorio}</span>
                <Selo tom={selo.tom}>{selo.texto}</Selo>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div>
                  <dt className="text-texto-2">Plano</dt>
                  <dd>{PLANOS[c.plano].nome}</dd>
                </div>
                <div>
                  <dt className="text-texto-2">Ativa até</dt>
                  <dd className="font-mono-tabular">{traco(dataBr(c.ativaAte))}</dd>
                </div>
              </dl>
              {botao(c)}
            </li>
          );
        })}
      </ul>
      <div className="hidden overflow-x-auto rounded-lg border border-borda bg-superficie sm:block">
        <table className="w-full text-left text-sm">
          <thead className="font-mono-tabular text-xs uppercase tracking-[0.07em] text-texto-2">
            <tr className="border-b border-borda">
              {["Escritório", "Gestor", "CPF/CNPJ", "Plano", "Status", "Ativa até", "Criada em"].map((h) => (
                <th key={h} scope="col" className="px-3 py-3 font-normal">
                  {h}
                </th>
              ))}
              <th scope="col" className="px-3 py-3">
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-borda">
            {contas.map((c) => {
              const selo = seloDa(c, hoje);
              return (
                <tr key={c.id} className="h-12">
                  <th scope="row" className="px-3 py-2 font-medium text-texto">{c.nomeEscritorio}</th>
                  <td className="max-w-[14rem] truncate px-3 py-2 text-texto-2" title={c.emailGestor ?? undefined}>{traco(c.emailGestor)}</td>
                  {/* só o que a API manda, já mascarado: o documento inteiro nunca chega ao navegador */}
                  <td className="font-mono-tabular whitespace-nowrap px-3 py-2 text-texto-2">{c.documentoMascarado}</td>
                  <td className="whitespace-nowrap px-3 py-2">{PLANOS[c.plano].nome}</td>
                  <td className="px-3 py-2"><Selo tom={selo.tom}>{selo.texto}</Selo></td>
                  <td className="font-mono-tabular whitespace-nowrap px-3 py-2">{traco(dataBr(c.ativaAte))}</td>
                  <td className="font-mono-tabular whitespace-nowrap px-3 py-2">{dataBr(diaBr(c.criadaEm))}</td>
                  <td className="px-3 py-2 text-right">{botao(c)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function DialogoCortesia({
  conta,
  aberto,
  aoFechar,
  aoConcluir,
}: {
  conta: ContaSistema;
  aberto: boolean;
  aoFechar: () => void;
  aoConcluir: (mensagem: string) => Promise<void>;
}) {
  const hoje = hojeBr();
  const amanha = somarDias(hoje, 1);
  const temCortesia = emCortesia(conta, hoje);
  const [plano, setPlano] = useState<Plano>(conta.plano);
  const [ate, setAte] = useState(temCortesia ? (conta.ativaAte ?? "") : "");
  const [confirmando, setConfirmando] = useState(false);
  const [erroData, setErroData] = useState("");
  const nome = conta.nomeEscritorio;

  const salvar = useMutation({
    mutationFn: (corpo: { plano?: Plano; ativaAte?: string | null }) => api(`/api/sistema/contas/${conta.id}`, { method: "PATCH", body: corpo }),
    onSuccess: (_, corpo) => {
      // telemetria: T-14 (admin salvou ou encerrou a cortesia)
      const fim = corpo.ativaAte === undefined ? (temCortesia ? conta.ativaAte : null) : corpo.ativaAte;
      return aoConcluir(
        corpo.ativaAte === null
          ? `Cortesia encerrada: ${nome}.`
          : fim
            ? `Cortesia salva: ${nome} ativa até ${dataBr(fim)}.`
            : `Plano salvo: ${nome} no ${PLANOS[plano].nome}.`,
      );
    },
  });

  const enviar = () => {
    const corpo: { plano?: Plano; ativaAte?: string } = {};
    if (plano !== conta.plano) corpo.plano = plano;
    if (ate && ate !== conta.ativaAte) {
      if (ate < amanha) return setErroData("Escolha uma data a partir de amanhã.");
      corpo.ativaAte = ate;
    }
    if (!Object.keys(corpo).length) return setErroData("Escolha até quando a cortesia vale ou troque o plano.");
    setErroData("");
    salvar.mutate(corpo);
  };

  return (
    <Dialogo
      aberto={aberto}
      aoFechar={aoFechar}
      titulo={`Cortesia para ${nome}`}
      enviando={salvar.isPending}
      acoes={
        <>
          <Botao carregando={salvar.isPending} onClick={enviar}>
            {salvar.isPending ? "Salvando…" : "Salvar cortesia"}
          </Botao>
          <Botao variante="secundario" onClick={aoFechar} disabled={salvar.isPending}>
            Cancelar
          </Botao>
        </>
      }
    >
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-medium text-texto">Plano</legend>
        {(Object.keys(PLANOS) as Plano[]).map((p) => (
          <label key={p} className="flex min-h-11 cursor-pointer items-center gap-3 text-texto">
            <input type="radio" name="plano" value={p} checked={plano === p} onChange={() => setPlano(p)} className="size-5 accent-acento" />
            {PLANOS[p].nome}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="cortesia-ate" className="font-medium text-texto">Ativa até</label>
        <input
          id="cortesia-ate"
          type="date"
          min={amanha}
          value={ate}
          onChange={(e) => setAte(e.target.value)}
          aria-invalid={erroData ? true : undefined}
          aria-describedby={erroData ? "cortesia-ate-dica cortesia-ate-erro" : "cortesia-ate-dica"}
          className="min-h-11 rounded-lg border border-borda-campo bg-fundo px-3 text-base text-texto aria-invalid:border-perigo"
        />
        <p id="cortesia-ate-dica">O escritório fica liberado sem cobrança até o fim deste dia. No dia seguinte, volta a precisar de assinatura.</p>
        {erroData && <p id="cortesia-ate-erro" className="text-perigo">{erroData}</p>}
      </div>
      {temCortesia &&
        (confirmando ? (
          <div className="flex flex-col gap-2 rounded-lg border border-perigo p-3">
            <p className="text-texto">Tem certeza? O escritório pode ficar em modo leitura.</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Botao variante="perigo" carregando={salvar.isPending} onClick={() => salvar.mutate({ ativaAte: null })}>
                Encerrar cortesia
              </Botao>
              <Botao variante="secundario" onClick={() => setConfirmando(false)} disabled={salvar.isPending}>
                Voltar
              </Botao>
            </div>
          </div>
        ) : (
          <Botao variante="perigo" className="self-start" onClick={() => setConfirmando(true)}>
            Encerrar cortesia hoje
          </Botao>
        ))}
      {salvar.isError && <Aviso tom="erro">Não foi possível salvar. Nada mudou.</Aviso>}
    </Dialogo>
  );
}
