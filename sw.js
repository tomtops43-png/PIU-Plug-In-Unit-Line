/* PIU Line Web — offline app shell (network first, cache fallback) */
const CACHE = "piu-line-v56";
const SHELL = ["./", "index.html", "assets/css/app.css", "assets/css/mobile.css", "assets/js/mobile.js", "assets/js/i18n-dict.js", "assets/js/i18n.js", "assets/js/ui-dialog.js", "assets/js/config.js", "assets/js/api.js", "assets/js/report-pdf.js", "assets/js/staff.js", "assets/js/app.js", "assets/js/history.js", "assets/js/exam.js", "assets/js/practice.js", "assets/js/daily.js", "assets/js/test-report.js", "assets/js/testlog.js", "assets/js/dashboard.js", "assets/css/dashboard.css", "assets/img/icon.svg", "assets/img/icon-180.png", "assets/img/icon-192.png", "manifest.webmanifest"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return; // never cache Apps Script calls
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html"))));
});
