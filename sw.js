/* Typing Zen service worker, written by tools/make_sw.py: do not edit by hand.
   It keeps an offline copy of every file the app uses. VERSION changes whenever any of them does. */
const VERSION = "typing-zen-test-bf10a33da1";
/* Only this site's caches: the live and test sites share trix69.github.io, so never touch the other's. */
const MINE = (k) => /^typing\-zen\-test\-[0-9a-f]{10}$/.test(k);
const FILES = [
  "./",
  "index.html",
  "style.css?v=f8cc2d5d5b",
  "words.js?v=f8cc2d5d5b",
  "words-da.js?v=f8cc2d5d5b",
  "words-zh.js?v=f8cc2d5d5b",
  "data.js?v=f8cc2d5d5b",
  "copy.js?v=f8cc2d5d5b",
  "app.js?v=f8cc2d5d5b",
  "manifest.webmanifest",
  "fonts/atkinson-hyperlegible-latin-400-normal.woff2",
  "fonts/atkinson-hyperlegible-latin-700-normal.woff2",
  "fonts/dm-mono-latin-400-normal.woff2",
  "fonts/dm-mono-latin-500-normal.woff2",
  "fonts/dm-sans-latin-wght-normal.woff2",
  "fonts/outfit-latin-wght-normal.woff2",
  "icons/apple-touch-icon.png",
  "icons/bmc-qr.png",
  "icons/icon-192.png",
  "icons/icon-512-maskable.png",
  "icons/icon-512.png",
  "sounds/black/press/BACKSPACE.mp3",
  "sounds/black/press/ENTER.mp3",
  "sounds/black/press/GENERIC_R0.mp3",
  "sounds/black/press/GENERIC_R1.mp3",
  "sounds/black/press/GENERIC_R2.mp3",
  "sounds/black/press/GENERIC_R3.mp3",
  "sounds/black/press/GENERIC_R4.mp3",
  "sounds/black/press/SPACE.mp3",
  "sounds/black/release/BACKSPACE.mp3",
  "sounds/black/release/ENTER.mp3",
  "sounds/black/release/GENERIC.mp3",
  "sounds/black/release/SPACE.mp3",
  "sounds/blue/press/GENERIC_R0.mp3",
  "sounds/blue/press/GENERIC_R1.mp3",
  "sounds/blue/press/GENERIC_R2.mp3",
  "sounds/blue/press/GENERIC_R3.mp3",
  "sounds/blue/press/GENERIC_R4.mp3",
  "sounds/blue/release/GENERIC.mp3",
  "sounds/brown/press/BACKSPACE.mp3",
  "sounds/brown/press/ENTER.mp3",
  "sounds/brown/press/GENERIC_R0.mp3",
  "sounds/brown/press/GENERIC_R1.mp3",
  "sounds/brown/press/GENERIC_R2.mp3",
  "sounds/brown/press/GENERIC_R3.mp3",
  "sounds/brown/press/GENERIC_R4.mp3",
  "sounds/brown/press/SPACE.mp3",
  "sounds/brown/release/BACKSPACE.mp3",
  "sounds/brown/release/ENTER.mp3",
  "sounds/brown/release/GENERIC.mp3",
  "sounds/brown/release/SPACE.mp3",
  "sounds/red/press/BACKSPACE.mp3",
  "sounds/red/press/ENTER.mp3",
  "sounds/red/press/GENERIC_R0.mp3",
  "sounds/red/press/GENERIC_R1.mp3",
  "sounds/red/press/GENERIC_R2.mp3",
  "sounds/red/press/GENERIC_R3.mp3",
  "sounds/red/press/GENERIC_R4.mp3",
  "sounds/red/press/SPACE.mp3",
  "sounds/red/release/BACKSPACE.mp3",
  "sounds/red/release/ENTER.mp3",
  "sounds/red/release/GENERIC.mp3",
  "sounds/red/release/SPACE.mp3",
  "sounds/yellow/press/BACKSPACE.mp3",
  "sounds/yellow/press/ENTER.mp3",
  "sounds/yellow/press/GENERIC_R0.mp3",
  "sounds/yellow/press/GENERIC_R1.mp3",
  "sounds/yellow/press/GENERIC_R2.mp3",
  "sounds/yellow/press/GENERIC_R3.mp3",
  "sounds/yellow/press/GENERIC_R4.mp3",
  "sounds/yellow/press/SPACE.mp3",
  "sounds/yellow/release/BACKSPACE.mp3",
  "sounds/yellow/release/ENTER.mp3",
  "sounds/yellow/release/GENERIC.mp3",
  "sounds/yellow/release/SPACE.mp3"
];
self.addEventListener("install", (e) => {
  /* Everything at once, so a half-saved copy is never used: every file is downloaded first and only then saved,
     and the old copy stays until this one is complete. Each download tells this site's open pages how far it has
     got, for the update window's progress bar (user's request, 2026-12-06); the scope keeps the live and test
     sites' messages apart (they share trix69.github.io).
     A new copy then waits: it takes over only when the page asks (Update in the app, user's request 2026-11-12:
     Later keeps this build), or by itself once every page of the app is closed. The first copy has nothing to
     wait for. */
  e.waitUntil((async () => {
    let done = 0;
    const tell = async () => {
      const n = done;
      for (const c of await self.clients.matchAll({ includeUncontrolled: true, type: "window" }))
        c.postMessage({ tzSaving: n / FILES.length, scope: self.registration.scope });
    };
    const got = await Promise.all(FILES.map(async (f) => {
      const r = await fetch(new Request(f, { cache: "reload" }));
      if (!r.ok) throw new Error(f + " " + r.status);
      done++; tell().catch(() => {});
      return [f, r];
    }));
    const c = await caches.open(VERSION);
    await Promise.all(got.map(([f, r]) => c.put(f, r)));
    /* Pages from 1.20 or earlier never tell a waiting copy to go ahead: they expected it to take over by itself,
       so their Check for updates hung on "Updating to …" (Trix's iPhone on 1.20-test, 2026-12-06). When the copy
       in use is one of those (its app.js never sends "skipWaiting"), this one takes over at once, as they expect. */
    if (await oldPages()) self.skipWaiting();
  })());
});
async function oldPages() {
  for (const k of await caches.keys()) {
    if (k === VERSION || !MINE(k)) continue;
    const c = await caches.open(k);
    for (const r of await c.keys()) {
      if (!/\/app\.js(\?|$)/.test(new URL(r.url).pathname + new URL(r.url).search)) continue;
      const res = await c.match(r);
      return !!res && !(await res.text()).includes('"skipWaiting"');
    }
  }
  return false;
}
self.addEventListener("message", (e) => { if (e.data === "skipWaiting") self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== VERSION && MINE(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || req.cache === "no-store") return; /* Settings > Check for updates asks the network */
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  /* Only the app itself opens from the saved copy: any other page (docs/privacy.html) goes to the network, or it
     would open the app instead (the Violin Toolkit rule). */
  const scope = new URL(self.registration.scope).pathname;
  if (req.mode === "navigate" && url.pathname !== scope && url.pathname !== scope + "index.html") return;
  e.respondWith((async () => {
    const c = await caches.open(VERSION);
    /* Pages open from the saved copy (any ?v= in the address is ignored); files come from it too. */
    const hit = req.mode === "navigate" ? (await c.match("index.html")) : await c.match(req);
    if (hit) return hit;
    try {
      return await fetch(req);
    } catch {
      return req.mode === "navigate"
        ? new Response("Typing Zen isn't saved on this device yet. Open it once with the internet on.",
          { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } })
        : Response.error();
    }
  })());
});
