import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { authCliente } from "@/auth-cliente";
import { Aviso, Botao, Campo, TelaSimples } from "@/componentes/ui";
import { sessaoProvavel } from "@/consultas";
import { erroDoCodigo } from "./segundo-fator";

export function Entrar() {
  const [params] = useSearchParams();
  const navegar = useNavigate();
  const consultas = useQueryClient();
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  // segundo fator (M-8): o login com e-mail e senha volta `twoFactorRedirect`, sem sessão, até o código ser conferido
  const [passo, setPasso] = useState<"senha" | "app" | "recuperacao">("senha");
  const volta = params.get("volta")?.startsWith("/") ? params.get("volta")! : "/"; // só caminho interno

  async function entrou() {
    sessaoProvavel.marcar(true);
    await consultas.invalidateQueries();
    navegar(volta);
  }

  async function enviar(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const email = String(f.get("email") ?? "").trim();
    setErro("");
    setEnviando(true);
    const { data, error } = await authCliente.signIn.email({ email, password: String(f.get("senha") ?? "") });
    setEnviando(false);
    if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) return setPasso("app");
    if (!error) return entrou();
    if (error.code === "EMAIL_NOT_VERIFIED") return navegar(`/confirme-o-email?email=${encodeURIComponent(email)}`);
    setErro(error.status === 429 ? "Muitas tentativas. Espere um minuto e tente de novo." : "E-mail ou senha incorretos.");
  }

  async function conferir(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const code = String(new FormData(ev.currentTarget).get("codigo") ?? "").replace(/\s/g, "");
    setErro("");
    setEnviando(true);
    const { error } =
      passo === "app" ? await authCliente.twoFactor.verifyTotp({ code }) : await authCliente.twoFactor.verifyBackupCode({ code });
    setEnviando(false);
    if (!error) return entrou();
    setErro(erroDoCodigo(error));
    if (error.code === "INVALID_TWO_FACTOR_COOKIE") setPasso("senha");
  }

  if (passo !== "senha")
    return (
      <TelaSimples titulo="Confirme que é você">
        <form key={passo} onSubmit={conferir} className="flex flex-col gap-4">
          {erro && <Aviso tom="erro">{erro}</Aviso>}
          {passo === "app" ? (
            <Campo
              id="codigo"
              name="codigo"
              rotulo="Código do aplicativo"
              dica="Abra o aplicativo autenticador e digite os 6 números da Central do Correspondente."
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]{6,7}"
              maxLength={7}
              autoFocus
              required
            />
          ) : (
            <Campo
              id="codigo"
              name="codigo"
              rotulo="Código de recuperação"
              dica="Um dos códigos que você guardou ao ativar o segundo fator. Cada um vale uma vez."
              autoComplete="off"
              autoFocus
              required
            />
          )}
          <Botao type="submit" carregando={enviando}>Confirmar</Botao>
        </form>
        <button
          type="button"
          onClick={() => {
            setErro("");
            setPasso(passo === "app" ? "recuperacao" : "app");
          }}
          className="min-h-11 self-start text-sm text-marca underline"
        >
          {passo === "app" ? "Usar um código de recuperação" : "Usar o código do aplicativo"}
        </button>
      </TelaSimples>
    );

  return (
    <TelaSimples titulo="Entrar">
      {params.get("confirmado") && <Aviso tom="ok">E-mail confirmado. Agora é só entrar.</Aviso>}
      {params.get("senha") === "nova" && <Aviso tom="ok">Senha alterada. Entre com a senha nova.</Aviso>}
      <form onSubmit={enviar} className="flex flex-col gap-4">
        {erro && <Aviso tom="erro">{erro}</Aviso>}
        <Campo id="email" name="email" type="email" rotulo="E-mail" autoComplete="email" required />
        <Campo id="senha" name="senha" type="password" rotulo="Senha" autoComplete="current-password" required />
        <Botao type="submit" carregando={enviando}>Entrar</Botao>
      </form>
      <div className="flex flex-col gap-2 text-sm text-texto-2">
        <Link to="/esqueci-a-senha" className="text-marca underline">Esqueci a senha</Link>
        <p>Ainda não tem escritório? <Link to="/criar-escritorio" className="text-marca underline">Criar escritório</Link></p>
      </div>
    </TelaSimples>
  );
}
