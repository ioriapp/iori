import { join } from "node:path";
import type { Page } from "@playwright/test";
import type { HostInfo } from "../../packages/protocol/src/index.ts";
import { expect, test } from "./fixtures/test.ts";
import { releaseSource } from "./fixtures/update-source.ts";

test.use({
  clientUpdates: true,
  locale: "ja-JP",
  viewport: { width: 1280, height: 900 },
  // Use the fixture's service interface so the Host can offer updates.
  hostEnvironment: {
    IORI_UI_SERVICE_BUNDLE:
      process.env.IORI_UI_HOST_DISTRIBUTION ?? process.cwd(),
  },
});

function webUiAction(page: Page, host: HostInfo) {
  const section = page.locator("section").filter({
    has: page.getByRole("heading", { name: "WebUIを有効にするHostを選ぶ" }),
  });
  const action = host.coLocatedWebUi ? "セットアップ" : "更新を開く";
  return section
    .locator("div")
    .filter({
      has: page.getByText(host.hostName, { exact: true }),
      hasText: action,
    })
    .getByRole("button", { name: action, exact: true })
    .first();
}

async function screenshots(page: Page, view: string) {
  const directory = process.env.IORI_PREVIOUS_HOST_SCREENSHOT_DIR;
  if (!directory) return;
  for (const [width, colorScheme] of [
    [1280, "light"],
    [390, "dark"],
    [1280, "dark"],
  ] as const) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveCSS("color-scheme", colorScheme);
    const suffix = colorScheme === "light" ? "-light" : "";
    await page.screenshot({
      path: join(directory, `previous-host-${view}-${width}${suffix}.png`),
      animations: "disabled",
    });
  }
}

test(
  "接続したHostの更新候補を表示し、チャネルを切り替えてモバイルとWebUIの設定を開ける",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const host = await app.request("host.info", {});
    const target = app.clientReleaseVersion!;
    await releaseSource(page, app, target);
    await app.updates.publish();
    await app.open(page);
    await page.getByRole("button", { name: "設定", exact: true }).click();
    await page.getByRole("tab", { name: /^更新/ }).click();
    const row = page
      .locator("[data-iori-update-host]")
      .filter({ hasText: host.hostName });
    const status = row.getByRole("status");
    await expect(status).toContainText(`${host.version} → ${target}`);
    await row.getByRole("button", { name: /その他の操作$/ }).click();
    await page
      .getByRole("menuitemcheckbox", { name: "開発バージョンを受け取る" })
      .click();
    await expect(status).toHaveText(
      `${host.version} → ${target} · 開発バージョン`,
    );
    await expect(
      row.getByRole("button", { name: "更新", exact: true }),
    ).toBeEnabled();
    await expect(page.getByText("iori Client", { exact: true })).toBeVisible();
    await expect(page.getByText(/^PC\s*アプリ$|^開発$/)).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await screenshots(page, "updates");

    await page.getByRole("tab", { name: "モバイルとWebUI" }).click();
    await expect(webUiAction(page, host)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await screenshots(page, "mobile-webui");
  },
);
