// Qual casca de carregamento mostrar antes do JS do app (regras em src/index.css, "Casca de carregamento").
// Carregado no <head>, sem defer, para valer desde o primeiro quadro; fora do HTML por causa da CSP (public/_headers).
// Mesma regra das rotas (src/rotas.tsx) e mesma chave de consultas.ts (sessaoProvavel).
(function () {
  var p = location.pathname, sessao = false;
  try { sessao = !!localStorage.getItem("sessaoProvavel"); } catch { /* sem localStorage: visitante */ }
  document.documentElement.dataset.casca =
    p === "/landing" || (p === "/" && !sessao) ? "landing" : p === "/" || p === "/escritorios" || p.indexOf("/e/") === 0 ? "app" : "simples";
})();
