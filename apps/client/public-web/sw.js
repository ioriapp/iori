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

function showPush(data) {
  try {
    const { id, title, body, target } = data.json();
    if (title && typeof title === "string")
      return self.registration.showNotification(title, {
        body,
        tag: id,
        data: { target: notificationTarget(target) },
        icon,
        badge: icon,
      });
  } catch {
    // WebKit requires a visible notification even for unreadable pushes.
  }
  return self.registration.showNotification("iori", { icon, badge: icon });
}

self.addEventListener("push", (event) => {
  event.waitUntil(showPush(event.data));
});

async function openNotification(target) {
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  const client = windows.find(
    ({ url }) =>
      new URL(url).origin === self.location.origin &&
      !url.includes("files-tab="),
  );
  if (client) {
    await client.focus();
    if (target) client.postMessage({ type: "iori:notification-click", target });
    return;
  }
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
