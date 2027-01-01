import type { Locator, Page } from "@playwright/test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  test,
  expect,
  visibleTerminal,
  terminalId,
  sendLine,
  type App,
} from "./fixtures/test.ts";
import { createTeam, openPath, launch } from "./fixtures/journeys.ts";
import { releaseSource } from "./fixtures/update-source.ts";
const desktop = { tag: ["@desktop", "@web-only"] };

function stripOldHostFields(json: string, depth = 0): string {
  if (depth > 5) return json;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return json;
  }
  let changed = false;
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    if ("teamPlan" in record) {
      delete record.teamPlan;
      changed = true;
    }
    const status = record.cliStatus;
    if (status && typeof status === "object" && "seen" in status) {
      delete (status as Record<string, unknown>).seen;
      changed = true;
    }
    for (const [key, value] of Object.entries(record)) {
      if (typeof value === "string" && (key === "json" || key === "result")) {
        const next = stripOldHostFields(value, depth + 1);
        if (next !== value) {
          record[key] = next;
          changed = true;
        }
      } else {
        visit(value);
      }
    }
  };
  visit(parsed);
  return changed ? JSON.stringify(parsed) : json;
}

type SnapshotJson = {
  type?: string;
  host?: { publicKey?: string; version?: string };
};
type ServerMessage = {
  event?: string;
  payload?: { connectionId?: string; subscriptionId?: string; json?: string };
};

async function fixedOrderUpdates(
  page: Page,
  app: App,
  version: string,
  options: { stripOldHostFields?: boolean } = {},
) {
  const bridge = new URL(app.url).searchParams.get("iori-bridge");
  if (!bridge) throw new Error("Missing development bridge URL");
  const toClient = (data: unknown) =>
    options.stripOldHostFields
      ? stripOldHostFields(String(data))
      : String(data);
  let firstCheck = true;
  let openCheck!: () => void;
  const checkGate = new Promise<void>((resolve) => {
    openCheck = resolve;
  });
  const connections = new Map<string, string>();
  const snapshots = new Map<string, ServerMessage>();
  const completed = new Set<string>();
  const channels = {
    schemaVersion: 1,
    generation: 1,
    publishedAt: "2026-01-01T00:00:00Z",
    stable: { version },
  };
  await page.routeWebSocket(bridge, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((data) => {
      const message = JSON.parse(String(data)) as {
        id?: number;
        command?: string;
        args?: { connectionId?: string; json?: string };
      };
      const { id, command, args } = message;
      const reply = (result: unknown) =>
        socket.send(JSON.stringify({ id, result }));
      if (command === "native_update_options")
        return reply({
          version,
          restartsAfterInstall: true,
          foregroundOnly: false,
        });
      if (command === "native_update_check") return reply(null);
      if (command === "native_release_channels") {
        if (firstCheck) {
          firstCheck = false;
          void checkGate.then(() => reply(channels));
          return;
        }
        return reply(channels);
      }
      if (command === "native_request" && args?.json) {
        const request = JSON.parse(args.json) as {
          method?: string;
          operationId?: string;
          params?: { version?: string };
        };
        const hostKey = args.connectionId
          ? connections.get(args.connectionId)
          : undefined;
        if (
          request.method === "host.update" &&
          hostKey &&
          completed.has(hostKey)
        ) {
          const target = request.params?.version ?? version;
          reply(
            JSON.stringify({
              ok: true,
              result: {
                operationId: request.operationId,
                kind: "update",
                phase: "succeeded",
                completed: ["host"],
                version: target,
              },
            }),
          );
          const snapshot = snapshots.get(hostKey);
          if (snapshot?.payload?.json) {
            const updated = structuredClone(snapshot);
            const event = JSON.parse(updated.payload!.json!) as SnapshotJson;
            if (event.host) event.host.version = target;
            updated.payload!.json = JSON.stringify(event);
            snapshots.set(hostKey, updated);
            socket.send(toClient(JSON.stringify(updated)));
          }
          return;
        }
      }
      server.send(data);
    });
    server.onMessage((data) => {
      const message = JSON.parse(String(data)) as ServerMessage;
      if (message.event === "native://stream" && message.payload?.json) {
        const event = JSON.parse(message.payload.json) as SnapshotJson;
        if (
          event.type === "snapshot" &&
          event.host?.publicKey &&
          message.payload.connectionId
        ) {
          connections.set(message.payload.connectionId, event.host.publicKey);
          snapshots.set(event.host.publicKey, message);
        }
      }
      socket.send(toClient(data));
    });
  });
  return {
    releaseInitialCheck: () => openCheck(),
    complete: (hostKey: string) => completed.add(hostKey),
  };
}

async function dragHost(page: Page, from: Locator, to: Locator) {
  await from.hover();
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  const announcement = page
    .getByRole("status")
    .filter({ hasText: /Picked up\.|Move to this position\./ });
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2);
  await expect(announcement).toContainText(
    /Picked up\.|Move to this position\./,
  );
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.up();
  await expect(
    page.getByRole("status").filter({ hasText: "Dropped." }),
  ).toBeAttached();
}

test(
  "設定を開いても更新タブに切り替えず、Hostのバージョンから該当行を開ける",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const second = await app.addHost({ updates: true });
    await app.registerHost(second);
    await releaseSource(page, app, second.updateVersion!);
    await app.open(page);
    const settings = page.getByRole("button", {
      name: "Settings",
      exact: true,
    });
    const mark = page.getByRole("img", { name: "Update available" });
    await expect(settings.locator(mark)).toBeVisible();
    await settings.click();
    await expect(
      page.getByRole("tab", { name: "This device" }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("tab", { name: /^Updates/ }).locator(mark),
    ).toBeVisible();
    const hostTab = page.getByRole("tab", { name: "Host", exact: true });
    await expect(hostTab.locator(mark)).toHaveCount(0);
    await hostTab.click();
    await page
      .getByRole("navigation", { name: "Settings" })
      .locator(`[data-iori-host-key="${second.hostKey}"]`)
      .click();
    await page.getByRole("button", { name: "Open Updates" }).click();
    const row = page.locator(`[data-iori-update-host="${second.hostKey}"]`);
    await expect(row).toBeFocused();
    await expect(
      row.getByRole("button", { name: "Update", exact: true }),
    ).toBeEnabled();
    await expect(
      page.locator(`[data-iori-update-host="${app.hostKey}"]`),
    ).toContainText("Up to date");
  },
);

for (const { stop, title } of [
  {
    stop: true,
    title:
      "停止が必要なHostを開始前に一度だけ確認し、複数Hostの進行と失敗を表示する",
  },
  { stop: false, title: "作業を止めずに残りのHostだけ更新する" },
])
  test(title, desktop, async ({ page, registeredApp: app }) => {
    const host = await app.addHost({ updates: true });
    const ready = await app.addHost({ updates: true });
    await app.registerHost(host);
    await app.registerHost(ready);
    await releaseSource(page, app, host.updateVersion!);
    await app.open(page);
    await openPath(page, host.folder, host.hostKey);
    await launch(page, host.cliId);
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "ACTOR_READY");
    await sendLine(
      visibleTerminal(page),
      JSON.stringify({ id: "active", hook: "UserPromptSubmit" }),
    );
    await app.terminalText(id, "ACTOR_HOOK:active");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: /^Updates/ }).click();
    await page.setViewportSize({ width: 900, height: 800 });
    const all = page.getByRole("button", { name: "Update all", exact: true });
    await all.click();
    const dialog = page.getByRole("dialog", {
      name: "Update all",
      exact: true,
    });
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await expect(dialog).toContainText("Running work on 1 Host will stop.");
    await expect(dialog).not.toContainText(host.hostName);
    await dialog.getByRole("button", { name: "Show details" }).click();
    await expect(dialog).toContainText("1 conversation");
    await expect(dialog.locator("[data-iori-maintenance-work]")).toContainText(
      host.cliId,
    );
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(all).toBeFocused();
    await expect(page.getByRole("progressbar")).toHaveCount(0);
    await all.click();
    await dialog
      .getByRole("button", {
        name: stop ? "Stop and update all" : "Update the rest without stopping",
      })
      .click();
    await expect(dialog).toBeHidden();
    const first = page.locator(`[data-iori-update-host="${host.hostKey}"]`);
    const next = page.locator(`[data-iori-update-host="${ready.hostKey}"]`);
    await expect(next.getByRole("progressbar")).toBeVisible();
    await expect(first.getByRole("progressbar")).toHaveCount(stop ? 1 : 0);
    await ready.releaseAsset();
    await expect(next.getByRole("alert")).toContainText("verified");
    await host.releaseAsset();
    await expect(
      first.getByRole("button", {
        name: stop ? "Retry" : "Update",
        exact: true,
      }),
    ).toBeEnabled();
  });

test(
  "停止不要なら確認なしで並行更新し、一覧を閉じても失敗理由を表示して再試行できる",
  desktop,
  async ({ page, registeredApp: app }) => {
    const host = await app.addHost({ updates: true });
    const later = await app.addHost({ updates: true });
    await app.registerHost(host);
    await app.registerHost(later);
    await releaseSource(page, app, host.updateVersion!);
    await app.open(page);
    const settings = page.getByRole("button", {
      name: "Settings",
      exact: true,
    });
    await settings.click();
    const updates = page.getByRole("tab", { name: /^Updates/ });
    await updates.click();
    await app.faults.hold("host.update.prepare", { hostKey: later.hostKey });
    await page.getByRole("button", { name: "Update all", exact: true }).click();
    await app.faults.clear();
    await expect(page.getByRole("progressbar")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await host.releaseAsset();
    await later.releaseAsset();
    await settings.click();
    await updates.click();
    const row = page.locator(`[data-iori-update-host="${host.hostKey}"]`);
    await expect(row.getByRole("alert")).toContainText("verified");
    await app.faults.fail("host.update");
    await row.getByRole("button", { name: "Retry" }).click();
    await expect(row.getByRole("alert")).toContainText("could not complete");
  },
);

test(
  "別のデバイスで中断した更新は再接続後に自動で再送せず、明示的に再試行できる",
  desktop,
  async ({ page, registeredApp: app }) => {
    const host = await app.addHost({ updates: true });
    const other = await app.addDevice();
    for (const [device, target] of [
      [app, page],
      [other.app, other.page],
    ] as const) {
      await device.registerHost(host);
      await releaseSource(target, device, host.updateVersion!);
      await device.open(target);
      await target
        .getByRole("button", { name: "Settings", exact: true })
        .click();
      await target.getByRole("tab", { name: /^Updates/ }).click();
    }
    await other.page
      .getByRole("button", { name: "Update", exact: true })
      .click();
    const row = page.locator(`[data-iori-update-host="${host.hostKey}"]`);
    await expect(row.getByRole("progressbar")).toBeVisible();
    await host.stop();
    await expect(row).toContainText("Offline");
    await host.start();
    await expect(
      row.getByRole("button", { name: "Update", exact: true }),
    ).toBeEnabled();
    const all = page.getByRole("button", { name: "Update all", exact: true });
    await expect(all).toBeEnabled();
    await app.faults.fail("host.update");
    await all.click();
    await expect(row.getByRole("alert")).toContainText("could not complete");
    await app.faults.clear();
    await row.getByRole("button", { name: "Retry" }).click();
    await expect(row.getByRole("progressbar")).toBeVisible();
    await host.releaseAsset();
    await expect(row.getByRole("alert")).toContainText("verified");
    await page.getByRole("tab", { name: "Host", exact: true }).click();
    await page
      .getByRole("navigation", { name: "Settings" })
      .locator(`[data-iori-host-key="${host.hostKey}"]`)
      .click();
    await expect(
      page.getByRole("button", { name: "Restart", exact: true }),
    ).toBeEnabled();
  },
);

test(
  "更新の確認・進行・切断・完了で更新タブの行の並び順を変えない",
  desktop,
  async ({ page, registeredApp: app }) => {
    const hostA = await app.addHost({ updates: true });
    const hostB = await app.addHost({ updates: true });
    await app.registerHost(hostA);
    await app.registerHost(hostB);
    const source = await fixedOrderUpdates(page, app, hostA.updateVersion!);
    await app.open(page);
    const sidebarHosts = page
      .getByRole("button")
      .and(page.locator("[data-iori-host-key][aria-expanded]"));
    await expect(sidebarHosts).toHaveCount(3);
    const sidebarHost = (key: string) =>
      page
        .getByRole("button")
        .and(page.locator(`[data-iori-host-key="${key}"][aria-expanded]`));
    await dragHost(
      page,
      sidebarHost(hostB.hostKey),
      sidebarHost(hostA.hostKey),
    );
    await expect(sidebarHosts.nth(0)).toHaveAttribute(
      "data-iori-host-key",
      app.hostKey,
    );
    await expect(sidebarHosts.nth(1)).toHaveAttribute(
      "data-iori-host-key",
      hostB.hostKey,
    );
    await expect(sidebarHosts.nth(2)).toHaveAttribute(
      "data-iori-host-key",
      hostA.hostKey,
    );
    // dnd-kit suppresses document clicks briefly after a drop.
    await page
      .getByRole("button", { name: "Settings", exact: true })
      .click({ delay: 100 });
    await page.getByRole("tab", { name: /^Updates/ }).click();
    const rows = page.locator(
      "[data-iori-update-host], [data-iori-update-source]",
    );
    const expectOrder = async () => {
      await expect(rows).toHaveCount(4);
      await expect(rows.nth(0)).toHaveAttribute(
        "data-iori-update-source",
        "client",
      );
      await expect(rows.nth(1)).toHaveAttribute(
        "data-iori-update-host",
        app.hostKey,
      );
      await expect(rows.nth(2)).toHaveAttribute(
        "data-iori-update-host",
        hostB.hostKey,
      );
      await expect(rows.nth(3)).toHaveAttribute(
        "data-iori-update-host",
        hostA.hostKey,
      );
    };
    await expect(page.getByText("Checking for updates")).toBeVisible();
    await expectOrder();
    source.releaseInitialCheck();
    const rowB = page.locator(`[data-iori-update-host="${hostB.hostKey}"]`);
    const rowA = page.locator(`[data-iori-update-host="${hostA.hostKey}"]`);
    await expect(rows.nth(0)).toContainText("Up to date");
    await expect(rows.nth(1)).toContainText("Up to date");
    await expect(rowB).toContainText("→");
    await expect(rowA).toContainText("→");
    await expectOrder();
    await page
      .getByRole("button", { name: "Check for updates", exact: true })
      .click();
    await expect(rows.nth(0)).toContainText("Up to date");
    await expectOrder();
    await rowB.getByRole("button", { name: "Update", exact: true }).click();
    await expect(rowB.getByRole("progressbar")).toBeVisible();
    await expectOrder();
    await hostB.stop();
    await expect(rowB).toContainText("Offline");
    await expectOrder();
    await hostB.start();
    const actionB = rowB.getByRole("button", { name: /^(Update|Retry)$/ });
    await expect(actionB).toBeEnabled();
    await expectOrder();
    source.complete(hostB.hostKey);
    await actionB.click();
    await expect(rowB).toContainText("Up to date");
    await expectOrder();
    source.complete(hostA.hostKey);
    await rowA.getByRole("button", { name: "Update", exact: true }).click();
    await expect(rowA).toContainText("Up to date");
    await expect(rows.nth(3)).toContainText("Up to date");
    await expectOrder();
  },
);

test(
  "旧HostがteamPlanとcliStatus.seenを返さなくても一覧を表示し、新ClientからHostを更新できる",
  desktop,
  async ({ page, registeredApp: app }) => {
    const host = await app.addHost({ updates: true });
    await app.registerHost(host);
    const source = await fixedOrderUpdates(page, app, host.updateVersion!, {
      stripOldHostFields: true,
    });
    await createTeam(app, { name: "Compat team" });
    const failureCli = "compat-failure";
    const script = fileURLToPath(
      new URL("../../verification/host/lifecycle-cli.mjs", import.meta.url),
    );
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: failureCli,
        name: failureCli,
        command: {
          shell: `'${process.execPath}' '${script}' --action failure`,
        },
        hooks: {
          format: "claude-settings",
          file: join(app.folder, "compat-settings.json"),
          sessionId: "session_id",
          rules: [
            { event: "SessionStart", state: "idle" },
            { event: "UserPromptSubmit", state: "active" },
            {
              event: "StopFailure",
              state: "done",
              outcome: "failure",
              failure: ["error"],
            },
          ],
        },
      }),
    });
    await app.open(page);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Compat team");
    const teamTerminal = await terminalId(visibleTerminal(page));
    await app.terminalText(teamTerminal, "ACTOR_PROMPT:");
    await sendLine(
      visibleTerminal(page),
      JSON.stringify({
        id: "plan",
        command: ["plan", "add", "--title", "Verify old Host"],
      }),
    );
    await app.terminalText(teamTerminal, /ACTOR_RESULT:plan:.*"ok":true/);
    const { terminals } = await app.request("terminal.list", {});
    expect(
      terminals.find((terminal) => terminal.id === teamTerminal)?.teamPlan
        ?.total,
    ).toBe(1);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: failureCli, exact: true })
      .click();
    const failedTerminal = await terminalId(visibleTerminal(page));
    await app.terminalText(failedTerminal, "LIFECYCLE_READY:");
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-files"]').click();
    await app.input(failedTerminal, "first request\r");
    await expect(
      page.locator(`[data-iori-terminal-row="${teamTerminal}"]`),
    ).toBeVisible();
    const failedRow = page.locator(
      `[data-iori-terminal-row="${failedTerminal}"]`,
    );
    await expect(failedRow).toBeVisible();
    await expect(
      failedRow.getByRole("img", { name: "Failed", exact: true }),
    ).toBeVisible();
    const attention = page.locator('[data-iori-action="attention-open"]');
    await expect(attention).toBeDisabled();
    await page.locator('[data-iori-action="sidebar-group-recent"]').click();
    const recentList = page.locator('[data-iori-view="sidebar-recent-list"]');
    await expect(recentList).toBeVisible();
    await expect(
      recentList.locator(`[data-iori-terminal-row="${teamTerminal}"]`),
    ).toBeVisible();
    await expect(
      page.locator(
        `[data-iori-status-section="failed"] [data-iori-terminal-row="${failedTerminal}"]`,
      ),
    ).toBeVisible();
    await page.locator('[data-iori-action="sidebar-group-workspace"]').click();
    source.releaseInitialCheck();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: /^Updates/ }).click();
    const row = page.locator(`[data-iori-update-host="${host.hostKey}"]`);
    await expect(
      row.getByRole("button", { name: "Update", exact: true }),
    ).toBeEnabled();
    source.complete(host.hostKey);
    await row.getByRole("button", { name: "Update", exact: true }).click();
    await expect(row).toContainText("Up to date");
  },
);
