import { useQueryClient } from "@tanstack/react-query";
import { desativarPush } from "@/push";
import { useEffect, useRef } from "react";
import { Navigate, NavLink, Outlet, useNavigate, useParams } from "react-router";
import { authCliente } from "@/auth-cliente";
import { sessaoProvavel, ultimoEscritorio } from "@/consultas";
import { useClientes } from "@/consultas-escritorio";
import { hojeBr } from "@/regras/datas";
import { ativo, resumo } from "@/regras/processo";
import { usePortalClientes } from "@/consultas-portal";
import { cn } from "@/lib/cn";
import { ROTULO_PERFIL } from "@/regras/rotulos";
import type { Eu } from "@/tipos-api";
import { FaixaConta } from "./FaixaConta";
import { RecusaModoLeitura } from "./RecusaModoLeitura";
import { PainelFicha } from "@/telas/ficha/PainelFicha";
import { PainelFichaPortal } from "@/telas/ficha/PainelFichaPortal";
import { ProvedorEnviou } from "./Enviou";
import { Botao, Marca } from "./ui";

/** Casca do escritório: menu lateral 240px (gaveta abaixo de 900 px), faixa de conta e tela da rota. */
export function Casca({ eu }: { eu: Eu }) {
  const { contaId } = useParams();
  const escritorio = eu.escritorios.find((e) => e.contaId === contaId);
  const gaveta = useRef<HTMLDialogElement>(null);
  const navegar = useNavigate();
  const consultas = useQueryClient();
  const ehCorretor = escritorio?.perfil === "corretor";
  // a casca do corretor não chama as rotas do escritório (responderiam 404)
  const clientes = useClientes(contaId ?? "", { ativo: !!escritorio && !ehCorretor });

  useEffect(() => {
    if (!escritorio) return;
    ultimoEscritorio.guardar(escritorio.contaId);
    sessaoProvavel.marcar(true);
  }, [escritorio]);

  if (!escritorio) return <Navigate to="/" replace />;

  const sair = async () => {
    // a inscrição de push deste aparelho sai antes da sessão (DESIGN_SPEC §5.5); falha aqui não impede a saída
    await desativarPush().catch(() => undefined);
    await authCliente.signOut();
    sessaoProvavel.marcar(false);
    consultas.clear();
    navegar("/entrar");
  };

  const raiz = `/e/${escritorio.contaId}`;
  // o atalho de importação some quando o escritório já tem clientes (só funciona em conta vazia)
  const semClientes = clientes.data?.length === 0;
  // conta que pede atenção do gestor: ponto no item "Assinatura" (DESIGN_SPEC §5.2)
  const atencao = ["pendente", "em_atraso", "suspensa"].includes(escritorio.statusAssinatura) && !(escritorio.ativa && escritorio.statusAssinatura === "pendente");
  const itens: { para: string; rotulo: string; fim: boolean; contador?: "clientes" | "cobrar" | "portal"; atencao?: boolean }[] = ehCorretor
    ? [{ para: raiz, rotulo: "Meus clientes", fim: true, contador: "portal" }]
    : [
    { para: raiz, rotulo: "Início", fim: true },
    { para: `${raiz}/clientes`, rotulo: "Clientes", fim: false, contador: "clientes" },
    { para: `${raiz}/cobrar`, rotulo: "Cobrar hoje", fim: false, contador: "cobrar" },
    { para: `${raiz}/corretores`, rotulo: "Corretores parceiros", fim: false },
    ...(escritorio.perfil === "gestor"
      ? [
          { para: `${raiz}/vgv`, rotulo: "VGV e comissões", fim: false },
          ...(semClientes ? [{ para: `${raiz}/importar`, rotulo: "Importar do protótipo", fim: false }] : []),
          { para: `${raiz}/equipe`, rotulo: "Equipe e acessos", fim: false },
          { para: `${raiz}/assinatura`, rotulo: "Assinatura", fim: false, atencao },
        ]
      : []),
    { para: `${raiz}/avisos`, rotulo: "Avisos", fim: false },
      ];

  const menu = (
    <nav aria-label="Menu principal" className="flex flex-col gap-1">
      {itens.map((i) => (
        <NavLink
          key={i.para}
          to={i.para}
          end={i.fim}
          onClick={() => gaveta.current?.close()}
          className={({ isActive }) =>
            cn(
              "relative flex min-h-11 items-center rounded-lg px-3 text-sm font-medium transition-colors duration-[120ms]",
              // item ativo: barra de 2px no acento à esquerda e texto branco (DESIGN-SISTEMA.md)
              isActive
                ? "bg-superficie-sutil text-texto before:absolute before:inset-y-2.5 before:left-0 before:w-0.5 before:rounded-full before:bg-acento"
                : "text-texto-2 hover:bg-superficie-sutil hover:text-texto",
            )
          }
        >
          <span className="flex w-full items-center justify-between gap-2">
            {i.atencao ? (
              <>
                <span aria-hidden="true">{i.rotulo}</span>
                <span className="sr-only">{i.rotulo}, precisa de atenção</span>
                <span aria-hidden="true" className={cn("size-2 rounded-full", escritorio.statusAssinatura === "suspensa" ? "bg-perigo" : "bg-aviso-texto")} />
              </>
            ) : (
              i.rotulo
            )}
            {i.contador === "portal" ? (
              <ContadorPortal conta={escritorio.contaId} />
            ) : (
              i.contador && <Contador conta={escritorio.contaId} tipo={i.contador} />
            )}
          </span>
        </NavLink>
      ))}
      {eu.escritorios.length > 1 && (
        <NavLink
          to="/escritorios"
          onClick={() => gaveta.current?.close()}
          className="mt-2 flex min-h-11 items-center rounded-lg px-3 text-sm text-texto-2 transition-colors duration-[120ms] hover:bg-superficie-sutil hover:text-texto"
        >
          Trocar de escritório
        </NavLink>
      )}
      {eu.usuario.adminSistema && (
        <NavLink
          to="/sistema"
          onClick={() => gaveta.current?.close()}
          className={cn(
            "flex min-h-11 items-center rounded-lg px-3 text-sm text-texto-2 transition-colors duration-[120ms] hover:bg-superficie-sutil hover:text-texto",
            eu.escritorios.length > 1 ? "" : "mt-2",
          )}
        >
          Painel do sistema
        </NavLink>
      )}
    </nav>
  );

  const cabecalhoMarca = (
    <div className="flex flex-col gap-2 px-2">
      <div className="flex items-center gap-2.5 text-sm font-medium tracking-tight text-texto">
        <Marca />
        <span>Central do Correspondente</span>
      </div>
      <div className="flex items-center justify-between gap-2 rounded-lg border border-borda bg-fundo px-3 py-2">
        <span className="truncate text-sm font-medium text-texto">{escritorio.nomeEscritorio}</span>
        <span className="font-mono-tabular shrink-0 rounded bg-superficie-sutil px-2 py-0.5 text-xs uppercase tracking-[0.07em] text-texto-2">
          {ROTULO_PERFIL[escritorio.perfil]}
        </span>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh min-[900px]:grid min-[900px]:grid-cols-[15rem_1fr]">
      <aside className="hidden border-r border-borda bg-superficie p-4 min-[900px]:sticky min-[900px]:top-0 min-[900px]:flex min-[900px]:h-dvh min-[900px]:flex-col min-[900px]:gap-6 min-[900px]:overflow-y-auto">
        {cabecalhoMarca}
        {menu}
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="flex h-14 items-center justify-between gap-3 border-b border-borda bg-superficie px-4 min-[900px]:px-8">
          <Botao variante="secundario" className="min-[900px]:hidden" onClick={() => gaveta.current?.showModal()} aria-haspopup="dialog">
            Menu
          </Botao>
          <div className="flex min-w-0 items-center gap-2.5">
            <p className="truncate text-sm font-medium text-texto">{escritorio.nomeEscritorio}</p>
            <span className="font-mono-tabular hidden text-xs uppercase tracking-[0.07em] text-texto-2 sm:inline">
              · {escritorio.plano === "com_corretores" ? "Plano Com corretores" : "Plano Simples"}
            </span>
          </div>
          <Botao variante="secundario" onClick={sair}>Sair</Botao>
        </header>
        <dialog
          ref={gaveta}
          aria-label="Menu"
          onClick={(e) => e.target === gaveta.current && gaveta.current.close()}
          className="m-0 h-dvh max-h-none w-72 max-w-[85vw] border-r border-borda bg-superficie p-4 text-texto backdrop:bg-black/60"
        >
          <div className="mb-4 flex items-center justify-between gap-2 px-2">
            <span className="font-mono-tabular text-xs uppercase tracking-[0.07em] text-texto-2">Menu</span>
            <Botao variante="secundario" onClick={() => gaveta.current?.close()}>Fechar</Botao>
          </div>
          <div className="flex flex-col gap-6">
            {cabecalhoMarca}
            {menu}
          </div>
        </dialog>
        <FaixaConta escritorio={escritorio} />
        <RecusaModoLeitura escritorio={escritorio} />
        <main className="mx-auto flex w-full max-w-[75rem] flex-col gap-6 p-4 min-[900px]:p-8">
          {ehCorretor ? (
            <>
              <Outlet context={escritorio} />
              <PainelFichaPortal escritorio={escritorio} />
            </>
          ) : (
            <ProvedorEnviou escritorio={escritorio}>
              <Outlet context={escritorio} />
              <PainelFicha escritorio={escritorio} />
            </ProvedorEnviou>
          )}
        </main>
      </div>
    </div>
  );
}

/** Contadores do menu, como no protótipo: clientes ativos e cobranças do dia. */
const classeContador = "font-mono-tabular rounded px-2 py-0.5 text-xs";

/** Corretor: quantos clientes dele estão com processo ativo. */
function ContadorPortal({ conta }: { conta: string }) {
  const clientes = usePortalClientes(conta);
  if (!clientes.data) return null;
  return <span className={cn(classeContador, "bg-superficie-sutil text-texto-2")}>{clientes.data.filter(ativo).length}</span>;
}

function Contador({ conta, tipo }: { conta: string; tipo: "clientes" | "cobrar" }) {
  const clientes = useClientes(conta);
  if (!clientes.data) return null;
  const r = resumo(clientes.data, hojeBr(), new Date());
  const n = tipo === "clientes" ? r.ativos : r.hoje;
  if (tipo === "cobrar" && !n) return null;
  return (
    <span
      className={cn(
        classeContador,
        tipo === "cobrar" ? "bg-aviso-fundo text-aviso-texto" : "bg-superficie-sutil text-texto-2",
      )}
    >
      {n}
    </span>
  );
}
