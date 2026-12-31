import { releaseSource } from "./fixtures/update-source.ts";
import type { Locator, Page } from "@playwright/test";
import { test, expect, type App } from "./fixtures/test.ts";

test.use({ clientUpdates: true });

test(
  "Client更新の確認と進行と失敗を表示し設定を保持する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await releaseSource(page, app, app.clientReleaseVersion!);
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: /^Updates/ }).click();
    const updates = page.locator('[data-iori-view="client-update"]');
    await updates
      .getByRole("button", { name: "Check for updates", exact: true })
      .click();
    await expect(updates.getByRole("alert").first()).toBeVisible();
    await app.updates.publish();
    await updates
      .getByRole("button", { name: "Check for updates", exact: true })
      .click();
    await expect(
      updates.locator('[data-iori-state="update-version"]'),
    ).toHaveText(app.clientReleaseVersion!);
    const development = page.locator(
      '[data-iori-action="receive-development-versions"]',
    );
    const more = page.getByRole("button", {
      name: "More actions for iori Client",
    });
    await more.click();
    await development.click();
    await page.reload();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: /^Updates/ }).click();
    await more.click();
    await expect(development).toBeChecked();
    await page.keyboard.press("Escape");
    await updates
      .getByRole("button", { name: "Restart to update", exact: true })
      .click();
    await expect(
      updates.getByRole("button", { name: "Downloading update", exact: true }),
    ).toBeDisabled();
    await app.updates.failDownload();
    await expect(updates.getByRole("alert").first()).toBeVisible();
    await expect(
      updates.getByRole("button", {
        name: "Retry",
        exact: true,
      }),
    ).toBeEnabled();
  },
);

test(
  "Androidの更新は確認画面を開き直せる時だけインストールを続けるボタンを表示する",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    // Replace only Android's native installer at the browser bridge.
    let confirmation: (available: boolean) => void;
    await page.routeWebSocket(
      new URL(app.url).searchParams.get("iori-bridge")!,
      (route) => {
        const server = route.connectToServer();
        let optionsId: number;
        confirmation = (available) =>
          route.send(
            JSON.stringify({
              event: "native://update-confirmation",
              payload: available,
            }),
          );
        route.onMessage((data) => {
          const { id, command } = JSON.parse(String(data)) as {
            id: number;
            command: string;
          };
          if (command === "native_update_options") optionsId = id;
          if (command === "native_update_download")
            route.send(JSON.stringify({ id }));
          // Android's installation command remains pending while the
          // PackageInstaller confirmation is open.
          else if (command === "native_update_install") return;
          else if (command === "native_update_resume_installation") {
            confirmation(false);
            route.send(JSON.stringify({ id }));
          } else server.send(data);
        });
        server.onMessage((data) => {
          const response = JSON.parse(String(data)) as {
            id?: number;
            result?: Record<string, unknown>;
          };
          if (response.id === optionsId && response.result) {
            response.result.restartsAfterInstall = false;
            response.result.foregroundOnly = true;
            route.send(JSON.stringify(response));
          } else route.send(data);
        });
      },
    );

    await app.updates.publish();
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: /^Updates/ }).click();
    const updates = page.locator('[data-iori-view="client-update"]');
    await updates
      .getByRole("button", { name: "Download and install", exact: true })
      .click();
    const installing = updates.getByRole("button", {
      name: "Installing update",
      exact: true,
    });
    const resume = updates.getByRole("button", {
      name: "Continue installation",
      exact: true,
    });
    await expect(installing).toBeDisabled();
    await expect(resume).toBeHidden();

    confirmation!(true);
    await expect(resume).toBeEnabled();
    await expect(installing).toBeHidden();

    await resume.click();
    await expect(installing).toBeDisabled();
    await expect(resume).toBeHidden();
  },
);

test(
  "一括更新はHostの結果を待ってiori Clientを準備し、自動で再起動しない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const host = await app.addHost({ updates: true });
    await app.registerHost(host);
    const steps: string[] = [];
    await releaseSource(page, app, host.updateVersion!, undefined, {
      download: () => {
        steps.push("download");
      },
      install: () => {
        steps.push("install");
      },
    });
    await app.updates.publish();
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: /^Updates/ }).click();
    await expect(
      page.getByRole("button", { name: "Restart to update" }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "Update all", exact: true }).click();
    await expect(page.getByRole("progressbar")).toBeVisible();
    await expect(
      page.locator("header").filter({
        has: page.getByRole("heading", { name: "Updates", exact: true }),
      }),
    ).toBeFocused();
    await expect(
      page.getByRole("button", { name: "Waiting", exact: true }),
    ).toBeVisible();
    expect(steps).toEqual([]);
    await host.releaseAsset();
    await expect(
      page.getByRole("alert").filter({ hasText: "verified" }),
    ).toBeVisible();
    const restart = page.getByRole("button", { name: "Restart now" });
    await expect(restart).toBeEnabled();
    await expect(restart).not.toBeFocused();
    expect(steps).toEqual(["download"]);
  },
);

test.describe("チャネル設定に未対応のHost", () => {
  test.use({ locale: "ja-JP" });
  const desktop = { tag: ["@desktop", "@web-only"] };

  async function openUpdates(
    page: Page,
    app: App,
    hostVersion: string,
    rejectChannelSet: "invalid_request" | "unsupported" = "unsupported",
  ) {
    await releaseSource(page, app, "0.1.198", {
      legacy: true,
      hostVersion,
      prerelease: "1.0.0",
      rejectChannelSet,
      hostUpdate: (operationId) => ({
        operationId,
        kind: "update",
        phase: "restarting",
        version: "1.0.0",
      }),
      request: () => {
        throw new Error("Unexpected WebUI request");
      },
    });
    await app.updates.publish();
    await app.open(page);
    await page.getByRole("button", { name: "設定", exact: true }).click();
    await page.getByRole("tab", { name: /^更新/ }).click();
    return page
      .locator("[data-iori-update-host]")
      .filter({ hasText: app.hostName });
  }

  test(
    "開発バージョンの旧Hostは操作なしで候補を表示し、更新後のHostに選択を保存する",
    desktop,
    async ({ page, registeredApp: app }) => {
      const row = await openUpdates(page, app, "0.1.206");
      await expect(row.getByRole("status")).toHaveText(
        "0.1.206 → 1.0.0 · 開発バージョン",
      );
      await expect(
        page.getByText("iori Client", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText(/^PC\s*アプリ$|^開発$/)).toHaveCount(0);
      await row.getByRole("button", { name: "更新", exact: true }).click();
      await expect(row.getByRole("status")).toHaveText(
        "1.0.0 · 開発バージョン · 最新",
      );
      await expect(row.getByRole("alert")).toHaveCount(0);
      expect((await app.request("host.info", {})).updateChannel).toBe(
        "prerelease",
      );
    },
  );

  async function toggleChannel(row: Locator) {
    await row.getByRole("button", { name: /その他の操作$/ }).click();
    await row
      .page()
      .getByRole("menuitemcheckbox", { name: "開発バージョンを受け取る" })
      .click();
  }

  test(
    "安定バージョンの旧Hostで開発バージョンを選ぶと更新できる",
    desktop,
    async ({ page, registeredApp: app }) => {
      const row = await openUpdates(page, app, "0.1.198");
      await expect(row.getByRole("status")).toHaveText("0.1.198 · 最新");
      await toggleChannel(row);
      await expect(row.getByRole("status")).toHaveText(
        "0.1.198 → 1.0.0 · 開発バージョン",
      );
      await expect(
        row.getByRole("button", { name: "更新", exact: true }),
      ).toBeEnabled();
      await expect(row.getByRole("alert")).toHaveCount(0);
    },
  );

  test(
    "旧Hostがinvalid_requestを返しても開発バージョンをオフにして再度選べる",
    desktop,
    async ({ page, registeredApp: app }) => {
      const row = await openUpdates(page, app, "0.1.206", "invalid_request");
      await expect(row).toContainText("0.1.206 → 1.0.0");
      await toggleChannel(row);
      await expect(row).toContainText("最新");
      await expect(row.getByRole("alert")).toHaveCount(0);
      await toggleChannel(row);
      await expect(row).toContainText("0.1.206 → 1.0.0");
      await expect(row.getByRole("alert")).toHaveCount(0);
      await expect(
        row.getByRole("button", { name: "更新", exact: true }),
      ).toBeEnabled();
    },
  );
});
