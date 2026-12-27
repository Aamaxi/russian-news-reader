self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let title = "Читалка · New Job Match";
      let body = "New matching job postings are ready to review.";
      let targetUrl = "/jobs.html";

      if (event.data) {
        try {
          const data = event.data.json();
          if (data.title) title = data.title;
          if (data.body) body = data.body;
          if (data.url) targetUrl = data.url;
        } catch {
          const txt = event.data.text();
          if (txt) body = txt;
        }
      } else {
        try {
          const res = await fetch("/api/push?latest=1", { cache: "no-store" });
          if (res.ok) {
            const json = await res.json();
            if (json?.latest?.title) title = json.latest.title;
            if (json?.latest?.body) body = json.latest.body;
            if (json?.latest?.url) targetUrl = json.latest.url;
          }
        } catch {
          // Use fallback copy if offline
        }
      }

      await self.registration.showNotification(title, {
        body,
        icon: "/apple-touch-icon.png",
        badge: "/apple-touch-icon.png",
        data: { url: targetUrl },
      });
    })()
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || "/jobs.html";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes(targetUrl) && "focus" in client) {
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
