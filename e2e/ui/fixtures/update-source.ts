import type { Page } from "@playwright/test";
import type { App } from "./test.ts";

// Only substitute the native release and WebUI management endpoints. Host
// maintenance still uses the registered Host and its real update fixture.
export async function releaseSource(
  page: Page,
  app: App,
  version: string,
  web?: {
    installed?: boolean;
    legacy?: boolean;
    hostUpdate?: (operationId: string) => object;
    status?: (hostKey: string) => object;
    request: (method: string, params: Record<string, unknown>) => unknown;
    verify?: () => string;
  },
  client?: { download: () => void; install: () => void },
) {
  const bridge = new URL(app.url).searchParams.get("iori-bridge");
  if (!bridge) return;
  await page.routeWebSocket(bridge, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const { id, command, args } = JSON.parse(String(message));
      const reply = (result: unknown) =>
        socket.send(JSON.stringify({ id, result }));
      if (client && command === "native_update_download")
        return reply(client.download());
      if (client && command === "native_update_install")
        return reply(client.install());
      if (command === "native_release_channels")
        return reply({
          schemaVersion: 1,
          generation: 1,
          publishedAt: "2026-01-01T00:00:00Z",
          stable: { version },
        });
      if (web && command === "native_web_setup_verify_public_url")
        return reply(web.verify?.() ?? "ok");
      if (web && command === "native_request") {
        const request = JSON.parse(args.json);
        if (web.hostUpdate && request.method === "host.update.prepare")
          return reply(
            JSON.stringify({
              ok: true,
              result: {
                canContinue: true,
                hasOpenTerminals: false,
                targets: [],
              },
            }),
          );
        if (web.hostUpdate && request.method === "host.update")
          return reply(
            JSON.stringify({
              ok: true,
              result: web.hostUpdate(request.operationId),
            }),
          );
        if (request.method.startsWith("webUi.")) {
          const result = web.request(request.method, request.params);
          return reply(
            JSON.stringify(
              result instanceof Error
                ? { ok: false, error: { code: result.message } }
                : { ok: true, result },
            ),
          );
        }
      }
      server.send(message);
    });
    server.onMessage((message) => {
      if (
        (web?.installed || web?.legacy) &&
        String(message).includes("snapshot")
      ) {
        const response = JSON.parse(String(message));
        if (response.event === "native://stream") {
          const event = JSON.parse(response.payload.json);
          if (event.type === "snapshot") {
            if (web.hostUpdate) event.host.maintenanceAvailable = true;
            event.host.coLocatedWebUi = web.legacy
              ? undefined
              : (web.status?.(event.host.publicKey) ?? {
                  installed: true,
                  running: true,
                  version,
                });
            response.payload.json = JSON.stringify(event);
            socket.send(JSON.stringify(response));
            return;
          }
        }
      }
      socket.send(message);
    });
  });
}
