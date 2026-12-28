// Service worker: makes the app open instantly (and offline) from cache, and shows push notifications.

const CACHE = "city-pulse-v1";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/**
 * Cache key for live data. Location changes every few meters, so it's left out: a cached
 * answer from a block away is still a fine first paint before fresh data arrives.
 */
// Saved copies are per city, so switching cities offline shows that city's last view.
function dataKey(url) {
  const city = url.searchParams.get("city") ?? "boston";
  if (url.pathname === "/api/pulse") return `/api/pulse?city=${city}`;
  if (url.pathname === "/api/events") return `/api/events?city=${city}&date=${url.searchParams.get("date") ?? ""}`;
  if (url.pathname === "/api/places")
    return `/api/places?city=${city}&date=${url.searchParams.get("date") ?? ""}${url.searchParams.has("left") ? "&left" : ""}`;
  return null;
}

async function networkFirst(request, key) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put(key, res.clone());
    return res;
  } catch (err) {
    const cached = await cache.match(key);
    if (cached) return cached;
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const key = dataKey(url);
  if (key) {
    // The app asks for the cached copy first (x-bp-cache: only) to paint immediately.
    if (request.headers.get("x-bp-cache") === "only") {
      event.respondWith(
        caches.match(key).then((hit) => hit ?? new Response(null, { status: 504, statusText: "not cached" })),
      );
    } else {
      event.respondWith(networkFirst(request, key));
    }
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, "/"));
  }
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "City Pulse", {
      body: data.body || "",
      tag: data.tag,
      icon: "/icons/192.png",
      badge: "/icons/192.png",
      data: { url: data.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => w.url.startsWith(self.location.origin));
      if (open) {
        open.navigate(url);
        return open.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
