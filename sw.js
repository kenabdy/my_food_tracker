const CACHE = "food-tracker-v3";
const ASSETS = [
  "./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png",
  "./vendor/chart.umd.min.js", "./vendor/html5-qrcode.min.js", "./vendor/jspdf.umd.min.js"
];
// Paths that rarely change — safe to serve cache-first for speed.
const STATIC_ASSETS = [
  "./manifest.json", "./icon-192.png", "./icon-512.png",
  "./vendor/chart.umd.min.js", "./vendor/html5-qrcode.min.js", "./vendor/jspdf.umd.min.js"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// The app shell (index.html, this file, the manifest's own page) is network-first:
// whenever the phone is online it always fetches the latest version from GitHub Pages
// and refreshes the cache, falling back to the cached copy only when offline. This
// means a new deploy shows up the next time the app is opened, with no need to clear
// the app's storage. The heavier static files (vendor libraries, icons) rarely change,
// so those stay cache-first for speed, and still get refreshed in the background.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;

  const isStatic = STATIC_ASSETS.some((a) => url.pathname.endsWith(a.replace("./", "/")));

  if (isStatic) {
    e.respondWith(
      caches.match(e.request).then((cached) => {
        const fetchPromise = fetch(e.request).then((res) => {
          caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
          return res;
        }).catch(() => cached);
        return cached || fetchPromise;
      })
    );
    return;
  }

  e.respondWith(
    fetch(e.request).then((res) => {
      caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
      return res;
    }).catch(() => caches.match(e.request))
  );
});

// Best-effort reminder notifications. Reliability depends on Android/Chrome's
// battery management for installed PWAs — this is not guaranteed to fire while
// the app is closed, but will fire whenever the app is open at/after the set times.
self.addEventListener("periodicsync", (e) => {
  if (e.tag === "food-tracker-reminders") {
    e.waitUntil(checkReminders());
  }
});

// Reads the morning/evening times the user actually set (saved by index.html into
// IndexedDB, since this service worker has no access to localStorage). Falls back to
// 08:00/19:00 only if nothing has been saved yet.
function reminderDbGetTimes() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open("food-tracker-reminders", 1);
      req.onupgradeneeded = () => { req.result.createObjectStore("settings"); };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("settings", "readonly");
        const getReq = tx.objectStore("settings").get("times");
        getReq.onsuccess = () => resolve(getReq.result || { morning: "08:00", evening: "19:00" });
        getReq.onerror = () => resolve({ morning: "08:00", evening: "19:00" });
      };
      req.onerror = () => resolve({ morning: "08:00", evening: "19:00" });
    } catch (e) {
      resolve({ morning: "08:00", evening: "19:00" });
    }
  });
}

async function checkReminders() {
  try {
    const clientsList = await self.clients.matchAll();
    if (clientsList.length > 0) return; // app is open, let the page handle it
    // No open window — try a notification if permission already granted.
    const times = await reminderDbGetTimes();
    const now = new Date();
    const h = now.getHours();
    // periodicsync fires opportunistically (whenever the browser/OS decides, not
    // necessarily on the minute), so this matches on the hour of each saved time
    // rather than an exact minute — the closest a background check can realistically do.
    const matchesHour = (t) => {
      const parts = (t || "").split(":");
      return parseInt(parts[0], 10) === h;
    };
    if (matchesHour(times.morning) || matchesHour(times.evening)) {
      self.registration.showNotification("Food Tracker", {
        body: "Quick reminder to log your meals, water or weight today.",
        icon: "icon-192.png",
        tag: "food-tracker-reminder",
      });
    }
  } catch (err) {
    // ignore — best effort only
  }
}
