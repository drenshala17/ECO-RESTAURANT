self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let receivedPayload = {};
  try {
    receivedPayload = event.data ? event.data.json() : {};
  } catch {
    receivedPayload = {};
  }

  const payload =
    typeof receivedPayload === "object" &&
    receivedPayload !== null &&
    !Array.isArray(receivedPayload)
      ? receivedPayload
      : {};
  const title =
    typeof payload.title === "string" ? payload.title : "ECO-RESTAURANT";
  const options = {
    body:
      typeof payload.body === "string"
        ? payload.body
        : "Statusi i porosisë suaj është përditësuar.",
    icon: "/icon.svg",
    badge: "/icon.svg",
    tag:
      typeof payload.orderId === "string" &&
      typeof payload.status === "string"
        ? `order-${payload.orderId}-${payload.status}`
        : "eco-restaurant-order",
    renotify: false,
    data: { url: "/" },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(
      (windowClients) => {
        for (const client of windowClients) {
          if ("focus" in client) {
            return client.focus();
          }
        }

        return self.clients.openWindow("/");
      },
    ),
  );
});
