/** Mensagem do erro do Better Auth ao conferir o código do segundo fator (aplicativo ou recuperação). */
export function erroDoCodigo(e: { status: number; code?: string }): string {
  if (e.code === "INVALID_TWO_FACTOR_COOKIE") return "O tempo para digitar o código acabou. Entre de novo com e-mail e senha.";
  if (e.status === 429 || e.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE" || e.code === "ACCOUNT_TEMPORARILY_LOCKED")
    return "Muitas tentativas. Espere alguns minutos e tente de novo.";
  if (e.code === "INVALID_CODE" || e.code === "INVALID_BACKUP_CODE") return "Código incorreto. Confira e tente de novo.";
  return "Não foi possível conferir o código. Tente de novo.";
}

/** A chave secreta do `otpauth://` do Better Auth, para digitar à mão no aplicativo, em grupos de 4. */
export function chaveDoUri(totpURI: string): string {
  const chave = new URL(totpURI).searchParams.get("secret") ?? "";
  return chave.replace(/(.{4})(?=.)/g, "$1 ");
}
