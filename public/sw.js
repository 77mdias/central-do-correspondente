// Service worker só do lembrete diário (RF-35, D-45): mostra a notificação e abre o link ao tocar.
// Sem handler de fetch e sem cache: nada da API (exportação inclusive) passa por aqui (parecer do #44).

self.addEventListener("push", (evento) => {
  let m = {};
  try {
    m = evento.data ? evento.data.json() : {};
  } catch {
    m = {};
  }
  const titulo = typeof m.titulo === "string" ? m.titulo : "Central do Correspondente";
  // só caminho interno: a notificação nunca abre outro site
  const url = typeof m.url === "string" && m.url.startsWith("/") && !m.url.startsWith("//") ? m.url : "/";
  evento.waitUntil(
    self.registration.showNotification(titulo, {
      body: typeof m.corpo === "string" ? m.corpo : "",
      icon: "/apple-touch-icon.png",
      badge: "/apple-touch-icon.png",
      tag: typeof m.tag === "string" ? m.tag : undefined,
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (evento) => {
  evento.notification.close();
  const url = new URL(evento.notification.data?.url || "/", self.location.origin).href;
  evento.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((janelas) => {
      for (const j of janelas) {
        if (j.url === url && "focus" in j) return j.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
