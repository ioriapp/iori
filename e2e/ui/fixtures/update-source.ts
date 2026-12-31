import type { Page } from "@playwright/test";
import type { App } from "./test.ts";

// Keep requests on the registered Host unless a scenario needs to reproduce
// an older protocol or substitute a release, installation or WebUI response.
export async function releaseSource(
  page: Page,
  app: App,
  version: string,
  web?: {
    installed?: boolean;
    legacy?: boolean | string[];
    prerelease?: string;
    hostVersion?: string;
    rejectChannelSet?: boolean | "invalid_request" | "unsupported";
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
    const legacyConnections = new Map<string, (version: string) => void>();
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
          ...(web?.prerelease && args?.includePrerelease
            ? { prerelease: { version: web.prerelease } }
            : {}),
        });
      if (web && command === "native_web_setup_verify_public_url")
        return reply(web.verify?.() ?? "ok");
      if (web && command === "native_request") {
        const request = JSON.parse(args.json);
        const upgradedSnapshot = legacyConnections.get(args.connectionId);
        if (
          upgradedSnapshot &&
          web.rejectChannelSet &&
          request.method === "host.update.channel.set"
        )
          return reply(
            JSON.stringify({
              ok: false,
              error: {
                code:
                  web.rejectChannelSet === true
                    ? "invalid_request"
                    : web.rejectChannelSet,
              },
            }),
          );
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
        if (web.hostUpdate && request.method === "host.update") {
          reply(
            JSON.stringify({
              ok: true,
              result: web.hostUpdate(request.operationId),
            }),
          );
          // Once the new Host reports its version, channel writes go to
          // the real Host, so host.info can verify the saved preference.
          legacyConnections.delete(args.connectionId);
          upgradedSnapshot?.(request.params.version);
          return;
        }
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
            const legacy = Array.isArray(web.legacy)
              ? web.legacy.includes(event.host.publicKey)
              : web.legacy;
            if (!legacy && !web.installed) return socket.send(message);
            if (web.hostUpdate) event.host.maintenanceAvailable = true;
            if (legacy) {
              const host = { ...event.host };
              legacyConnections.set(
                response.payload.connectionId,
                (version) => {
                  event.host = { ...host, version };
                  response.payload.json = JSON.stringify(event);
                  socket.send(JSON.stringify(response));
                },
              );
              delete event.host.updateChannel;
            }
            if (web.hostVersion) event.host.version = web.hostVersion;
            event.host.coLocatedWebUi = legacy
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
