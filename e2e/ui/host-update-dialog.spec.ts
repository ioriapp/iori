import type { Page } from "@playwright/test";
import {
  test,
  expect,
  visibleTerminal,
  terminalId,
  sendLine,
} from "./fixtures/test.ts";
import { openPath, launch, hostSettings } from "./fixtures/journeys.ts";

async function openHostSelector(page: Page, isMobile: boolean) {
  if (isMobile)
    await page.getByRole("button", { name: "Back to the settings list" }).tap();
  const host = page.getByRole("combobox", { name: "Host", exact: true });
  await host.click();
  return host;
}

test(
  "2台目のHostだけに更新があるとき設定の歯車からそのHostの更新画面を開く",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app, isMobile }) => {
    const second = await app.addHost({ updates: true });
    await app.registerHost(second);
    await app.open(page);

    const mark = page.getByRole("img", { name: "Update available" });
    const settings = page.getByRole("button", {
      name: "Settings",
      exact: true,
    });
    await expect(settings.locator(mark)).toBeVisible();

    // Registration selects the second Host. Select the first before opening Settings.
    await page.getByRole("button", { name: "Host settings" }).first().click();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await settings.click();
    await expect(
      page.getByRole("button", { name: "Update iori Host", exact: true }),
    ).toBeEnabled();

    const host = await openHostSelector(page, isMobile);
    const options = page.getByRole("option");
    await expect(options.nth(1).locator(mark)).toBeVisible();
    await expect(options.first().locator(mark)).toHaveCount(0);
    await options.first().click();
    await expect(host.locator(mark)).toBeVisible();
  },
);

test(
  "選んだHost更新の停止対象と進行と検証失敗を表示する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const host = await app.addHost({ updates: true });
    await app.registerHost(host);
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
