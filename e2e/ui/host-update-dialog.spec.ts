import {
  test,
  expect,
  visibleTerminal,
  terminalId,
  sendLine,
} from "./fixtures/test.ts";
import { openPath, launch } from "./fixtures/journeys.ts";
import { releaseSource } from "./fixtures/update-source.ts";
const desktop = { tag: ["@desktop", "@web-only"] };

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
