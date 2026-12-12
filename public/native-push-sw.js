async function receipt(data, event) {
  if (typeof data?.receiptId !== "string" || typeof data.receiptProof !== "string") return;
  await fetch("/api/sdk/push-receipts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    body: JSON.stringify({ receiptId: data.receiptId, receiptProof: data.receiptProof, event }),
  });
}

self.addEventListener("push", event => {
  if (!event.data) return;
  const data = event.data.json();
  event.waitUntil((async () => {
    await self.registration.showNotification(data.title || "Notification", {
      body: data.body, data: { destination: data.destination, receiptId: data.receiptId, receiptProof: data.receiptProof },
    });
    await receipt(data, "displayed");
  })());
});

self.addEventListener("notificationclick", event => {
  const data = event.notification.data;
  event.notification.close();
  event.waitUntil((async () => {
    let target = new URL("/", self.location.origin);
    if (typeof data?.destination === "string") {
      try {
        const candidate = new URL(data.destination, self.location.origin);
        if (candidate.origin === self.location.origin) target = candidate;
      } catch {}
    }
    await Promise.allSettled([receipt(data, "opened"), self.clients.openWindow(target.href)]);
  })());
});
