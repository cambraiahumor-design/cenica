// Service worker das matrículas. Só cuida de /matricula/, /icons/ e do manifest.
// Nunca guarda respostas da /api (contador de vagas e pagamento são sempre ao vivo) nem do /admin.
const VERSAO = "matricula-v1";
const CASCA = [
  "/matricula/",
  "/matricula/ficha",
  "/matricula/pagamento",
  "/matricula/sucesso",
  "/matricula/espera",
  "/matricula/matricula.css",
  "/matricula/matricula.js",
  "/icons/icon-192.png",
  "/manifest.webmanifest",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(CASCA)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((n) => n.startsWith("matricula-") && n !== VERSAO).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

function nossa(url) {
  return url.origin === self.location.origin &&
    (url.pathname.startsWith("/matricula/") || url.pathname.startsWith("/icons/") || url.pathname === "/manifest.webmanifest");
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (!nossa(url)) return; // o resto do site (e a /api) segue direto para a rede

  if (req.mode === "navigate") {
    // Páginas: rede primeiro (sempre a versão mais nova); sem internet, a cópia guardada.
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copia = res.clone();
          caches.open(VERSAO).then((c) => c.put(url.pathname, copia));
          return res;
        })
        .catch(() => caches.match(url.pathname, { ignoreSearch: true }).then((r) => r || caches.match("/matricula/")))
    );
    return;
  }

  // CSS, JS e ícones: responde com o que já tem e atualiza em segundo plano.
  e.respondWith(
    caches.match(req).then((guardado) => {
      const rede = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copia = res.clone();
            caches.open(VERSAO).then((c) => c.put(req, copia));
          }
          return res;
        })
        .catch(() => guardado);
      return guardado || rede;
    })
  );
});
