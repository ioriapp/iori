import type { Locator } from "@playwright/test";
import {
  test,
  expect,
  visibleTerminal,
  terminalId,
  sendLine,
} from "./fixtures/test.ts";
import { openPath, launch, hostSettings } from "./fixtures/journeys.ts";

async function verticalPositions(...elements: Locator[]) {
  return Promise.all(
    elements.map(async (element) => (await element.boundingBox())!.y),
  );
}

async function updateFrame(dialog: Locator) {
  const close = dialog.getByRole("button", { name: /^(Cancel|Close)$/ });
  const footer = dialog.locator('[data-slot="dialog-footer"]');
  const [y, first, last, frame] = await Promise.all([
    verticalPositions(
      dialog,
      dialog.getByRole("heading", { name: "Update iori Host", exact: true }),
      close,
    ),
    close.boundingBox(),
    footer.getByRole("button").last().boundingBox(),
    footer.boundingBox(),
  ]);
  expect(last!.x + last!.width).toBe(frame!.x + frame!.width);
  return { y, x: [first!.x, last!.x] };
}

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
    const maintenanceButtons = () =>
      verticalPositions(
        page.getByRole("button", { name: "Restart", exact: true }),
        page.getByRole("button", { name: "Uninstall", exact: true }),
      );
    const initial = await maintenanceButtons();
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
    expect(await maintenanceButtons()).toEqual(initial);
    await host.releaseAsset();
    await expect(page.locator('[data-iori-state="host-failed"]')).toContainText(
      "Could not update iori Host",
    );
    expect(await maintenanceButtons()).toEqual(initial);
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
    await expect(update).toBeVisible();
    const initial = await updateFrame(dialog);
    const bar = dialog.getByRole("progressbar");
    await expect(bar).toHaveCount(0);
    await app.faults.hold("host.update", { hostKey: first.hostKey });
    await update.click();
    await expect(bar).toBeVisible();
    await expect(bar).not.toHaveAttribute("aria-valuenow");
    await expect(update).toBeHidden();
    expect((await updateFrame(dialog)).y).toEqual(initial.y);
    await app.faults.clear();
    await expect(update).toBeVisible();
    await expect(bar).toHaveCount(1);
    await expect(bar).toHaveAttribute("aria-valuenow", /^\d+$/);
    expect(await updateFrame(dialog)).toEqual(initial);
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
    const confirm = dialog.getByRole("button", { name: "Update (1)" });
    await expect(confirm).toBeVisible();
    const initial = await updateFrame(dialog);
    await confirm.click();
    await expect(dialog.getByText("Could not update iori Host")).toBeVisible();
    const failed = await updateFrame(dialog);
    expect(failed.y).toEqual(initial.y);
    await app.faults.clear();
    await dialog.getByRole("button", { name: "Retry" }).click();
    await expect(dialog.getByRole("progressbar")).toBeVisible();
    expect(await updateFrame(dialog)).toEqual(failed);
    await host.releaseAsset();
    await expect(dialog.getByText("Could not update iori Host")).toBeVisible();
    expect(await updateFrame(dialog)).toEqual(failed);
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

test(
  "一括更新の確認から完了まで見出し、閉じる、次のHostが動かない",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page }) => {
    await page.goto(
      new URL("/src/catalog/index.html", process.env.IORI_UI_WEB_URL).href,
    );
    await page
      .getByRole("button", { name: "iori Hostを更新", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "iori Hostを更新" });
    const stage = dialog.getByRole("combobox", { name: "進行状況" });
    const nextHost = dialog.getByRole("heading", { name: "Host 2" });
    const frame = () =>
      verticalPositions(
        dialog,
        dialog.getByRole("heading", { name: "iori Hostを更新" }),
        dialog.getByRole("button", { name: "閉じる" }),
      );
    await expect(nextHost).toBeVisible();
    const initial = await frame();
    const next = (await nextHost.boundingBox())!.y;
    const bar = dialog.getByRole("progressbar");
    await expect(bar).toHaveCount(0);
    const checkPositions = async () => {
      expect(await frame()).toEqual(initial);
      expect((await nextHost.boundingBox())!.y).toBe(next);
    };
    await stage.selectOption({ label: "ダウンロード中" });
    await expect(bar).toBeVisible();
    await expect(bar).not.toHaveAttribute("aria-valuenow");
    await checkPositions();
    for (const percent of [0, 25, 75, 100]) {
      await stage.selectOption({ label: `ダウンロード中 ${percent}%` });
      await expect(bar).toHaveAttribute("aria-valuenow", String(percent));
      await checkPositions();
    }
    for (const label of ["インストール中", "再接続中"]) {
      await stage.selectOption({ label });
      await expect(bar).toBeVisible();
      await expect(bar).not.toHaveAttribute("aria-valuenow");
      await checkPositions();
    }
    await stage.selectOption({ label: "iori Hostを更新しました" });
    await expect(bar).toHaveCount(0);
    await checkPositions();
    await stage.selectOption({ label: "失敗" });
    await expect(dialog.getByRole("button", { name: "再試行" })).toBeVisible();
    await expect(bar).toHaveCount(0);
    expect(await frame()).toEqual(initial);
  },
);
