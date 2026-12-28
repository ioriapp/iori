import {
  test,
  expect,
  visibleTerminal,
  terminalId,
  sendLine,
} from "./fixtures/test.ts";
import { openPath, launch, hostSettings } from "./fixtures/journeys.ts";

type ButtonBox = { x: number; y: number; width: number; height: number };

function footerGap(primary: ButtonBox, cancel: ButtonBox, mobile: boolean) {
  return mobile
    ? cancel.y - (primary.y + primary.height)
    : primary.x - (cancel.x + cancel.width);
}

test(
  "設定の歯車は既定のタブを開き、更新できるHostを一覧から選べる",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const second = await app.addHost({ updates: true });
    await app.registerHost(second);
    await app.open(page);

    const mark = page.getByRole("img", { name: "Update available" });
    const settings = page.getByRole("button", {
      name: "Settings",
      exact: true,
    });
    await expect(settings.locator(mark)).toBeVisible();

    await settings.click();
    await expect(
      page.getByRole("tab", { name: "This device" }),
    ).toHaveAttribute("aria-selected", "true");
    const tab = page.getByRole("tab", { name: /^Host/ });
    await expect(tab.locator(mark)).toBeVisible();
    await tab.click();
    const nav = page.getByRole("navigation", { name: "Settings" });
    const secondHost = nav.locator(`[data-iori-host-key="${second.hostKey}"]`);
    await expect(secondHost.locator(mark)).toBeVisible();
    await expect(
      nav.locator(`[data-iori-host-key="${app.hostKey}"]`).locator(mark),
    ).toHaveCount(0);
    const dialog = page.getByRole("dialog", {
      name: "Update iori Host",
      exact: true,
    });
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    const bulk = nav.getByRole("button", { name: "Update all (1)" });
    await bulk.click();
    const update = dialog.getByRole("button", { name: "Update (1)" });
    await expect(update).toBeVisible();
    await expect(cancel).toBeFocused();
    const primary = (await update.boundingBox())!;
    const secondary = (await cancel.boundingBox())!;
    expect(primary.height).toBe(secondary.height);
    const gap = footerGap(
      primary,
      secondary,
      !!test.info().project.use.isMobile,
    );
    expect(gap).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(bulk).toBeFocused();
    await secondHost.click();
    const version = page.getByRole("button", {
      name: "Update iori Host",
      exact: true,
    });
    await version.click();
    await expect(cancel).toBeFocused();
    const single = dialog.getByRole("button", { name: "Update", exact: true });
    expect((await single.boundingBox())!.height).toBe(
      (await cancel.boundingBox())!.height,
    );
    await cancel.click();
    await expect(version).toBeFocused();
    await expect(tab.locator(mark)).toBeVisible();
  },
);

test(
  "選んだHost更新の停止対象と進行と検証失敗を表示する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const host = await app.addHost({ updates: true });
    await app.registerHost(host);
    const ready = await app.addHost({ updates: true });
    await app.registerHost(ready);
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
    await hostSettings(page, host.hostKey, "open-host-version");
    await expect(
      page.getByRole("heading", {
        name: "Version Update available",
        exact: true,
      }),
    ).toBeFocused();
    const all = page.getByRole("button", { name: "Update all (2)" });
    await all.click();
    const bulk = page.getByRole("dialog", {
      name: "Update iori Host",
      exact: true,
    });
    await expect(
      bulk.getByRole("button", { name: "Update (1)" }),
    ).toBeVisible();
    await expect(
      bulk.getByRole("button", { name: "Stop and update", exact: true }),
    ).toBeVisible();
    await expect(bulk.locator("[data-iori-maintenance-work]")).toContainText(
      host.cliId,
    );
    await bulk.getByRole("button", { name: "Cancel" }).click();
    await expect(all).toBeFocused();
    await page
      .getByRole("button", { name: "Update iori Host", exact: true })
      .click();
    const confirm = page.getByRole("dialog", {
      name: "Update iori Host",
      exact: true,
    });
    await expect(confirm.locator("[data-iori-maintenance-open]")).toBeVisible();
    await expect(confirm.locator("[data-iori-maintenance-work]")).toContainText(
      host.cliId,
    );
    await confirm
      .getByRole("button", { name: "Stop and update", exact: true })
      .click();
    await expect(
      page.getByRole("progressbar", {
        name: "Downloading the Host update",
        exact: true,
      }),
    ).toBeVisible();
    await host.releaseAsset();
    await expect(page.locator('[data-iori-state="host-failed"]')).toContainText(
      "Could not update iori Host",
    );
  },
);

test(
  "一括更新は確認できたHostだけを更新し、閉じた後も失敗を一覧と詳細に表示する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const first = await app.addHost({ updates: true });
    const later = await app.addHost({ updates: true });
    await app.registerHost(first);
    await app.registerHost(later);
    await app.open(page);
    await app.faults.hold("host.update.prepare", { hostKey: later.hostKey });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: /^Host/ }).click();
    const nav = page.getByRole("navigation", { name: "Settings" });
    const row = nav.locator(`[data-iori-host-key="${first.hostKey}"]`);
    await row.click();
    await nav.getByRole("button", { name: "Update all (2)" }).click();
    const dialog = page.getByRole("dialog", { name: "Update iori Host" });
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await expect(dialog.getByText("Checking", { exact: true })).toHaveCount(1);
    const update = dialog.getByRole("button", {
      name: "Update (1)",
      exact: true,
    });
    await update.click();
    await expect(dialog.getByRole("progressbar")).toBeVisible();
    await expect(update).toBeHidden();
    await app.faults.clear();
    await expect(update).toBeVisible();
    await expect(dialog.getByRole("progressbar")).toHaveCount(1);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(row).toContainText("Updating iori Host");
    await expect(
      page.getByRole("button", { name: "Update iori Host", exact: true }),
    ).toBeDisabled();
    await first.releaseAsset();
    await expect(row).toContainText("Could not update iori Host");
    await expect(page.locator('[data-iori-view="host-version"]')).toContainText(
      "Could not update iori Host",
    );
    await expect(
      nav.getByRole("button", { name: "Update all (2)" }),
    ).toBeVisible();
  },
);

test(
  "別のデバイスで更新が中断し旧バージョンに再接続しても、一括更新・更新・再起動を実行できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const host = await app.addHost({ updates: true });
    const other = await app.addDevice();
    await app.registerHost(host);
    await other.app.registerHost(host);
    await app.open(page);
    await other.app.open(other.page);
    await hostSettings(page, host.hostKey, "open-host-version");
    await hostSettings(other.page, host.hostKey, "open-host-version");
    await other.page.getByRole("button", { name: "Update iori Host" }).click();
    await other.page
      .getByRole("dialog", { name: "Update iori Host" })
      .getByRole("button", { name: "Update", exact: true })
      .click();
    await expect(
      page.getByRole("progressbar", { name: "Downloading the Host update" }),
    ).toBeVisible();
    await host.stop();
    const notes = page.getByRole("button", { name: "Release notes" });
    await expect(notes).toBeDisabled();
    await host.start();
    await expect(notes).toBeEnabled();

    const bulk = page.getByRole("button", { name: "Update all (1)" });
    const update = page.getByRole("button", {
      name: "Update iori Host",
      exact: true,
    });
    const restart = page.getByRole("button", { name: "Restart", exact: true });
    await expect(bulk).toBeEnabled();
    await expect(update).toBeEnabled();
    await expect(restart).toBeEnabled();
    await bulk.click();
    const dialog = page.getByRole("dialog", { name: "Update iori Host" });
    await app.faults.fail("host.update");
    await dialog.getByRole("button", { name: "Update (1)" }).click();
    await expect(dialog.getByText("Could not update iori Host")).toBeVisible();
    await app.faults.clear();
    await dialog.getByRole("button", { name: "Retry" }).click();
    await expect(dialog.getByRole("progressbar")).toBeVisible();
    await host.releaseAsset();
    await expect(dialog.getByText("Could not update iori Host")).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await app.faults.fail("host.update");
    await update.click();
    await dialog.getByRole("button", { name: "Update", exact: true }).click();
    await expect(
      page.getByText("The Host could not complete this operation. Retry."),
    ).toBeVisible();
    await app.faults.clear();

    await restart.click();
    await page
      .getByRole("dialog", { name: "Restart iori Host" })
      .getByRole("button", { name: "Restart", exact: true })
      .click();
    await expect(
      page.getByText("Could not restart iori Host", { exact: true }),
    ).toBeVisible();
  },
);
