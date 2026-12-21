/*
 * F6 – Service Worker של אזור הניהול (נרשם עם scope "/admin" מהדף /admin/notifications).
 * תפקידו היחיד: להציג התראה כשמגיעה הודעת push, ולפתוח את הניהול בלחיצה.
 * בלי מטמון ובלי offline – כל עמודי הניהול עוברים בשרת (בדיקת סשן).
 */
self.addEventListener("install", function () {
  self.skipWaiting();
});
self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", function (event) {
  var data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : "" };
  }
  var title = data.title || "קובי טולדנו";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      tag: data.tag || undefined,
      renotify: Boolean(data.tag),
      lang: "he",
      dir: "rtl",
      icon: "/icons/admin-192.png",
      badge: "/icons/admin-192.png",
      data: { url: safeUrl(data.url) },
    }),
  );
});

// רק נתיב פנימי תחת /admin
function safeUrl(u) {
  return typeof u === "string" && /^\/admin(\/[A-Za-z0-9\-/]*)?$/.test(u) ? u : "/admin";
}

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var target = new URL(safeUrl(event.notification.data && event.notification.data.url), self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (new URL(c.url).pathname.indexOf("/admin") === 0 && "focus" in c) {
          return c.focus().then(function (fc) {
            return fc && "navigate" in fc ? fc.navigate(target) : fc;
          });
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});

// הדפדפן החליף את המנוי (נדיר) – רושמים את החדש. אם אין סשן (401), הספר יפעיל שוב מהמסך "התראות".
self.addEventListener("pushsubscriptionchange", function (event) {
  var old = event.oldSubscription;
  var key = old && old.options ? old.options.applicationServerKey : null;
  var next = event.newSubscription
    ? Promise.resolve(event.newSubscription)
    : key
      ? self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      : Promise.resolve(null);
  event.waitUntil(
    next
      .then(function (sub) {
        if (!sub) return;
        return fetch("/api/admin/push-subscriptions", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(sub.toJSON()),
        });
      })
      .catch(function () {}),
  );
});
