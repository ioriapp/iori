self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

const icon = "/icons/icon-192.png";

// Never copy message text or other payload fields into a launch URL.
function notificationTarget(value) {
  if (!value) return;
  const { hostKey, terminalId, teamId } = value;
  if (
    typeof hostKey !== "string" ||
    typeof terminalId !== "string" ||
    (teamId !== undefined && typeof teamId !== "string")
  )
    return;
  return { hostKey, terminalId, ...(teamId !== undefined && { teamId }) };
}

async function showPush(data) {
  try {
    const { id, kind, title, body, target } = data.json();
    if (title && typeof title === "string") {
      const destination = notificationTarget(target);
      // Pushes queued before the update can still carry a per-child ID.
      const tag =
        kind === "teamCandidates" && destination?.teamId
          ? `team:${destination.hostKey}:${destination.teamId}`
          : id;
      await self.registration.showNotification(title, {
        body,
        tag,
        data: { target: destination },
        icon,
        badge: icon,
      });
      return;
    }
  } catch {
    // WebKit requires a visible notification even for unreadable pushes.
  }
  return self.registration.showNotification("iori", { icon, badge: icon });
}

self.addEventListener("push", (event) => {
  event.waitUntil(showPush(event.data).catch(() => {}));
});

async function mainWindows() {
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  return windows.filter(({ url }) => {
    const page = new URL(url);
    return (
      page.origin === self.location.origin &&
      (page.pathname === "/" || page.pathname === "/index.html") &&
      !page.searchParams.has("files-tab") &&
      !new URLSearchParams(page.hash.slice(1)).has("files-tab")
    );
  });
}

self.addEventListener("pushsubscriptionchange", (event) => {
  // Recheck the browser and server together. Only an explicit opt-in can
  // create a subscription. A closed page runs the same check on startup.
  event.waitUntil(
    mainWindows().then((windows) =>
      Promise.allSettled(
        windows.map(async (client) =>
          client.postMessage({ type: "iori:push-subscription-change" }),
        ),
      ),
    ),
  );
});

let latestClick;
async function openNotification(target) {
  const id = (latestClick = crypto.randomUUID());
  for (const client of await mainWindows().catch(() => [])) {
    if (latestClick !== id) return;
    try {
      // Do not wait for a suspended page to acknowledge preparation.
      if (target)
        client.postMessage({ type: "iori:notification-prepare", id, target });
      await client.focus();
      if (target) {
        if (latestClick === id)
          client.postMessage({ type: "iori:notification-click", id, target });
        else client.postMessage({ type: "iori:notification-cancel", id });
      }
      return;
    } catch {
      // A tab can close between enumeration, focus and delivery.
      if (target)
        try {
          client.postMessage({ type: "iori:notification-cancel", id });
        } catch {
          // The client is gone.
        }
    }
  }
  if (latestClick !== id) return;
  // Public keys and UUIDs are ASCII.
  const fragment = target
    ? "#notify=" +
      btoa(JSON.stringify(target))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/=+$/, "")
    : "";
  await self.clients.openWindow("/" + fragment);
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    openNotification(notificationTarget(event.notification.data?.target)),
  );
});
