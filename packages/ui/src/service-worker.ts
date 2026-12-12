/**
 * Service worker dos apps (fase 13, entrega 7). Guarda SÓ a casca: a página "sem conexão", o
 * manifesto e os ícones. Nenhum dado de contrato, documento ou resposta da API vai para o cache;
 * as navegações vão sempre à rede e, sem conexão, mostram a página "sem conexão".
 */
export function serviceWorkerSource(opts: {
  version: string;
  offlinePath: string;
  precache: string[];
}): string {
  const cache = `nx-shell-${opts.version}`;
  return `/* NexMind PWA ${JSON.stringify(opts.version)} */
const CACHE = ${JSON.stringify(cache)};
const OFFLINE = ${JSON.stringify(opts.offlinePath)};
const SHELL = ${JSON.stringify([opts.offlinePath, ...opts.precache])};

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('nx-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // Sempre da rede; o cache só responde a página "sem conexão".
    event.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
    return;
  }
  if (SHELL.includes(url.pathname)) {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
  }
});
`;
}

/** Resposta HTTP do service worker, sem cache intermediário. */
export function serviceWorkerResponse(source: string): Response {
  return new Response(source, {
    headers: {
      'content-type': 'application/javascript; charset=utf-8',
      'cache-control': 'no-cache, no-store, must-revalidate',
      'service-worker-allowed': '/',
    },
  });
}
