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

export async function estadoPush(): Promise<EstadoPush> {
  const sem = suportado();
  if (sem) return sem;
  if (Notification.permission === "denied") return "negado";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const inscricao = await reg?.pushManager.getSubscription();
  return inscricao && Notification.permission === "granted" ? "ativado" : "desativado";
}

/** chave VAPID pública (base64url) → bytes para o `applicationServerKey`. */
function bytesDaChave(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Pede a permissão, inscreve o aparelho e guarda a inscrição no servidor. Devolve o estado final. */
export async function ativarPush(): Promise<EstadoPush> {
  const sem = suportado();
  if (sem) return sem;
  const permissao = await Notification.requestPermission();
  if (permissao !== "granted") return permissao === "denied" ? "negado" : "desativado";
  const { chave } = esquemaChavePush.parse(await api("/api/push/chave"));
  if (!chave) throw new Error("push sem chave VAPID");
  const reg = await registro();
  await navigator.serviceWorker.ready;
  const inscricao = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesDaChave(chave) }));
  const json = inscricao.toJSON();
  await api("/api/push/inscrever", { body: { endpoint: json.endpoint, keys: json.keys } });
  return "ativado";
}

/**
 * Cancela no navegador e apaga no servidor. Na saída da conta, um erro do servidor não impede o resto
 * (a inscrição órfã cai sozinha no primeiro envio: 404/410 apaga).
 */
export async function desativarPush(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const inscricao = await reg?.pushManager.getSubscription();
  if (!inscricao) return;
  await api("/api/push/inscrever", { method: "DELETE", body: { endpoint: inscricao.endpoint } });
  await inscricao.unsubscribe();
}
