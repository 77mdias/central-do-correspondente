import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";

// Só sessão: entrar, sair, confirmar e-mail, recuperar senha e o segundo fator do administrador do sistema (M-8).
// O resto é a nossa API (src/api.ts).
export const authCliente = createAuthClient({ plugins: [twoFactorClient()] });
