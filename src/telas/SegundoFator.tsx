import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { encode } from "uqr";
import { authCliente } from "@/auth-cliente";
import { Aviso, Botao, Campo, Cartao, Rotulo } from "@/componentes/ui";
import { chaveDoUri, erroDoCodigo } from "./segundo-fator";

/**
 * `/sistema/segundo-fator` (M-8): cadastro do aplicativo autenticador do administrador. Senha → QR e chave →
 * códigos de recuperação (mostrados só aqui) → código do aplicativo. O painel abre depois do `verify-totp`.
 */
export function SegundoFator() {
  const navegar = useNavigate();
  const consultas = useQueryClient();
  const [dados, setDados] = useState<{ totpURI: string; backupCodes: string[] } | null>(null);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function comecar(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const password = String(new FormData(ev.currentTarget).get("senha") ?? "");
    setErro("");
    setEnviando(true);
    const { data, error } = await authCliente.twoFactor.enable({ password });
    setEnviando(false);
    if (data && "totpURI" in data) return setDados(data);
    setErro(
      error?.status === 429
        ? "Muitas tentativas. Espere alguns minutos e tente de novo."
        : error?.code === "INVALID_PASSWORD"
          ? "Senha incorreta."
          : "Não foi possível começar agora. Tente de novo.",
    );
  }

  async function confirmar(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const code = String(new FormData(ev.currentTarget).get("codigo") ?? "").replace(/\s/g, "");
    setErro("");
    setEnviando(true);
    const { error } = await authCliente.twoFactor.verifyTotp({ code });
    setEnviando(false);
    if (error) return setErro(erroDoCodigo(error));
    await consultas.invalidateQueries({ queryKey: ["sistema"] });
    navegar("/sistema");
  }

  return (
    <div className="flex max-w-[40rem] flex-col gap-6">
      <div className="flex flex-col gap-4">
        <Rotulo>Sistema</Rotulo>
        <h1 className="text-2xl font-semibold tracking-[-0.02em] min-[900px]:text-[2rem] min-[900px]:tracking-[-0.03em]">Segundo fator</h1>
        <p className="text-sm text-texto-2">
          O painel do sistema pede, além da senha, um código de um aplicativo autenticador (Google Authenticator, Microsoft
          Authenticator, 1Password ou outro).
        </p>
      </div>

      {!dados ? (
        <Cartao>
          <form onSubmit={comecar} className="flex flex-col gap-4">
            {erro && <Aviso tom="erro">{erro}</Aviso>}
            <Campo id="senha" name="senha" type="password" rotulo="Confirme sua senha" autoComplete="current-password" required />
            <Botao type="submit" carregando={enviando} className="self-start">
              Continuar
            </Botao>
          </form>
        </Cartao>
      ) : (
        <>
          <Cartao className="flex flex-col gap-3">
            <h2 className="text-lg font-medium">1. Leia o QR no aplicativo</h2>
            <QrCodigo texto={dados.totpURI} />
            <p className="text-sm text-texto-2">Se não der para ler, digite esta chave no aplicativo:</p>
            <p className="font-mono-tabular break-all text-base text-texto">{chaveDoUri(dados.totpURI)}</p>
          </Cartao>
          <Cartao className="flex flex-col gap-3">
            <h2 className="text-lg font-medium">2. Guarde os códigos de recuperação</h2>
            <Aviso tom="atencao">
              Guarde estes códigos num lugar seguro, fora deste aparelho. Cada um vale uma vez, para entrar se você perder o
              aplicativo. Eles não aparecem de novo.
            </Aviso>
            <ul aria-label="Códigos de recuperação" className="font-mono-tabular grid grid-cols-2 gap-2 text-base text-texto">
              {dados.backupCodes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </Cartao>
          <Cartao>
            <form onSubmit={confirmar} className="flex flex-col gap-4">
              <h2 className="text-lg font-medium">3. Confirme com o código do aplicativo</h2>
              {erro && <Aviso tom="erro">{erro}</Aviso>}
              <Campo
                id="codigo"
                name="codigo"
                rotulo="Código do aplicativo"
                dica="Os 6 números que o aplicativo mostra agora."
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9 ]{6,7}"
                maxLength={7}
                required
              />
              <Botao type="submit" carregando={enviando} className="self-start">
                Confirmar e abrir o painel
              </Botao>
            </form>
          </Cartao>
        </>
      )}
    </div>
  );
}

/**
 * QR do `otpauth://`, desenhado no navegador: a CSP não deixa usar serviço externo nem data URI. Módulos escuros
 * sobre branco e margem de 4 módulos (quiet zone) mesmo no tema escuro, senão os aplicativos não leem.
 */
export function QrCodigo({ texto }: { texto: string }) {
  const { data, size } = encode(texto, { border: 4 });
  return (
    <svg
      role="img"
      aria-label="QR code para cadastrar no aplicativo autenticador"
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-56 self-start rounded"
    >
      <rect width={size} height={size} fill="#fff" />
      {data.flatMap((linha, y) => linha.map((escuro, x) => escuro && <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#000" />))}
    </svg>
  );
}
