import { criarApp } from "./app";
import { criarAsaas } from "./asaas";
import { abrirPools } from "./db";
import { criarEnvio } from "./email";
import { registrarErro } from "./log";
import type { Env } from "./env";
import { rotinaAnexos } from "./rotinas/anexos";
import { rotinaAssinaturas } from "./rotinas/assinaturas";
import { rotinaLembrete } from "./rotinas/lembrete";
import { criarEnvioPush } from "./push";
import { criarS3 } from "./s3";

/** Cron das 6h UTC (3h de Brasília): rotina de anexos (RF-27) e, depois dela, a das assinaturas (§3.4, §3.7). */
async function rotinasDiarias(env: Env) {
  const pools = abrirPools(env);
  const s3 = criarS3(env);
  const enviar = criarEnvio(env);
  try {
    const r = await rotinaAnexos({ pool: pools.system, s3, enviar, appUrl: env.APP_URL });
    console.log("rotina de anexos", r); // só contagens
  } catch (e) {
    // sem relançar: o erro sem tratamento iria para o log com a mensagem inteira
    registrarErro("rotina diária", e);
  }
  try {
    const r = await rotinaAssinaturas({ pool: pools.system, asaas: criarAsaas(env), s3, enviar, appUrl: env.APP_URL });
    console.log("rotina das assinaturas", r); // só contagens
  } catch (e) {
    registrarErro("rotina das assinaturas", e);
  } finally {
    await pools.fechar();
  }
}

/** Cron das 11h UTC (8h de Brasília): lembrete diário das cobranças (RF-35, D-45). */
async function lembreteDiario(env: Env) {
  const pools = abrirPools(env);
  try {
    const r = await rotinaLembrete({ pool: pools.system, enviar: criarEnvio(env), enviarPush: criarEnvioPush(env), appUrl: env.APP_URL });
    console.log("lembrete diário", r); // só contagens
  } catch (e) {
    registrarErro("lembrete diário", e);
  } finally {
    await pools.fechar();
  }
}

export default {
  fetch: criarApp().fetch,
  scheduled(evento, env, ctx) {
    // um cron por rotina (wrangler.jsonc)
    if (evento.cron === "0 6 * * *") ctx.waitUntil(rotinasDiarias(env));
    if (evento.cron === "0 11 * * *") ctx.waitUntil(lembreteDiario(env));
  },
} satisfies ExportedHandler<Env>;
