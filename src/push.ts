import { api } from "@/api";
import { esquemaChavePush } from "@/regras/esquemas";

// Push do lembrete diário neste aparelho (RF-35, DESIGN_SPEC §5.5). A permissão só é pedida pelo clique em "Ativar".

export type EstadoPush = "nao_suportado" | "iphone_sem_app" | "desativado" | "ativado" | "negado";

const ehIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const instalado = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Suporte do navegador: no iPhone e no iPad, só com o app aberto pela tela de início (D-23). */
function suportado(): EstadoPush | null {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
    return ehIos() && !instalado() ? "iphone_sem_app" : "nao_suportado";
  if (ehIos() && !instalado()) return "iphone_sem_app";
  return null;
}

async function registro(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration("/")) ?? navigator.serviceWorker.register("/sw.js", { scope: "/" });
}

/** chave VAPID pública (base64url) → bytes para o `applicationServerKey`. */
function bytesDaChave(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const mesmaChave = (s: PushSubscription, chave: Uint8Array) => {
  const atual = s.options.applicationServerKey ? new Uint8Array(s.options.applicationServerKey) : null;
  return !!atual && atual.length === chave.length && atual.every((b, i) => b === chave[i]);
};

async function chaveAtual(): Promise<Uint8Array<ArrayBuffer>> {
  const { chave } = esquemaChavePush.parse(await api("/api/push/chave"));
  if (!chave) throw new Error("push sem chave VAPID");
  return bytesDaChave(chave);
}

const guardar = (s: PushSubscription) => {
  const json = s.toJSON();
  return api("/api/push/inscrever", { body: { endpoint: json.endpoint, keys: json.keys } });
};

/**
 * Estado do push neste aparelho. Se o navegador está inscrito, confere a chave (par VAPID trocado: a inscrição antiga
 * nunca entrega, então é cancelada) e reenvia a inscrição ao servidor em silêncio: cobre o envio que falhou na
 * ativação e o aparelho que passou para outra pessoa da mesma conta (o servidor guarda pelo id da sessão).
 */
export async function estadoPush(): Promise<EstadoPush> {
  const sem = suportado();
  if (sem) return sem;
  if (Notification.permission === "denied") return "negado";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const inscricao = await reg?.pushManager.getSubscription();
  if (!inscricao || Notification.permission !== "granted") return "desativado";
  try {
    if (!mesmaChave(inscricao, await chaveAtual())) {
      await inscricao.unsubscribe();
      return "desativado";
    }
    await guardar(inscricao);
  } catch {
    // sem rede agora: o estado do navegador vale; a próxima abertura tenta de novo
  }
  return "ativado";
}

/** Pede a permissão, inscreve o aparelho e guarda a inscrição no servidor. Devolve o estado final. */
export async function ativarPush(): Promise<EstadoPush> {
  const sem = suportado();
  if (sem) return sem;
  const permissao = await Notification.requestPermission();
  if (permissao !== "granted") return permissao === "denied" ? "negado" : "desativado";
  const chave = await chaveAtual();
  const reg = await registro();
  await navigator.serviceWorker.ready;
  let inscricao = await reg.pushManager.getSubscription();
  if (inscricao && !mesmaChave(inscricao, chave)) {
    await inscricao.unsubscribe();
    inscricao = null;
  }
  inscricao ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave });
  await guardar(inscricao);
  return "ativado";
}

/**
 * Apaga no servidor e cancela no navegador. O cancelamento local acontece mesmo se o servidor falhar (sessão expirada,
 * sem rede): a inscrição que sobrar no servidor fica sem destino e é apagada no primeiro envio (404/410).
 */
export async function desativarPush(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const inscricao = await reg?.pushManager.getSubscription();
  if (!inscricao) return;
  try {
    await api("/api/push/inscrever", { method: "DELETE", body: { endpoint: inscricao.endpoint } });
  } finally {
    await inscricao.unsubscribe();
  }
}
