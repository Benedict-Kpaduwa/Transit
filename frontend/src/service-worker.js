/*
 * Lets the app open without a connection. vite.config.ts fills in the two
 * constants at build time, so every release gets its own cache.
 *
 * Only this app's own files are kept. Live data is never served from here (an
 * old departure is worse than none), and neither are Mapbox's map tiles.
 */
const RELEASE = "__RELEASE__";
const FILES = ["__FILES__"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(RELEASE)
      .then((cache) => cache.addAll(["/", ...FILES]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== RELEASE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

// Servers vary responses by headers that make no difference to these files.
const saved = (request) => caches.match(request, { ignoreVary: true });

/** The network's answer, or the saved page if it takes too long. */
async function page(request) {
  const shell = await saved("/");
  const fresh = fetch(request);
  if (!shell) return fresh;
  const late = new Promise((resolve) => setTimeout(resolve, 4000, shell));
  return Promise.race([fresh.catch(() => shell), late]);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") event.respondWith(page(request));
  else event.respondWith(saved(request).then((found) => found ?? fetch(request)));
});

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // Browsers insist that every push shows something.
  }
  const { title = "Transit Live", body = "", tag, url } = message;
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      // A new message under an old tag should still buzz.
      renotify: !!tag,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge.png",
      data: { url },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url;
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then(async ([open]) => {
      if (!open) return self.clients.openWindow(url ?? "/");
      await open.focus();
      // The page goes there itself: navigating it from here could reload it.
      if (url) open.postMessage({ open: url });
    })
  );
});
