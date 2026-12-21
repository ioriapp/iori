import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import {
  test,
  expect,
  openFolder,
  type App,
  type ClientPlatform,
} from "./fixtures/test.ts";

function screenAfterReload(page: Page, platform: ClientPlatform) {
  return platform === "android"
    ? page.locator('[data-iori-view="mobile-list"]')
    : page.getByRole("navigation", { name: "Workspace" });
}

async function showMobileListAfterReload(page: Page, platform: ClientPlatform) {
  if (platform === "android") return;
  await expect(page.getByRole("img", { name: "Connected" })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to list" }).tap();
  await page.setViewportSize({ width: 320, height: 640 });
}

function mobileUsageHeader(page: Page) {
  return page.locator('header, [data-iori-view="mobile-list"]');
}

async function journey(page: Page, app: App, mobile: boolean) {
  await app.open(page);
  await openFolder(page, app, mobile);
  await expect(
    page.getByRole("button", { name: app.cliId, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: new RegExp(`${app.cliId} usage`) }),
  ).toHaveCount(0);
  const usage = (
    mobile ? mobileUsageHeader(page) : page.locator(".status-bar")
  ).getByRole("button", { name: /Usage test usage/ });
  await expect(usage).toHaveCount(0);
  const uploadId = randomUUID();
  const value = join(app.folder, "usage-value");
  await writeFile(value, "25");
  const script = `import { readFileSync } from "node:fs";
const remaining = Number(readFileSync(${JSON.stringify(value)}, "utf8"));
console.log(JSON.stringify({ windows: [{ remaining, minutes: 300 }] }));`;
  await app.request("cli.definition.file.write", {
    uploadId,
    first: true,
    data: Buffer.from(script).toString("base64"),
  });
  const saved = await app.request("cli.definition.save", {
    definition: JSON.stringify({
      schema: 1,
      id: "usage-test",
      name: "Usage test",
      command: { shell: "node --version" },
      usage: { script: "usage.mjs" },
    }),
    files: [{ name: "usage.mjs", uploadId }],
  });
  expect(saved).toHaveProperty("cliId", "usage-test");
  await page.reload();
  await expect(usage).toBeVisible();
  await expect(usage).toHaveAccessibleName(/75%/);
  await usage.click();
  await expect(
    page.getByRole("heading", { name: "Usage test", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/5h/).first()).toBeVisible();
  await writeFile(value, "50");
  await page
    .getByRole("button", { name: "Refresh usage", exact: true })
    .click();
  await expect(usage).toHaveAccessibleName(/50%/);
  return usage;
}

test(
  "PCで利用枠の表示と詳細を開き再取得する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await expect(await journey(page, app, false)).toBeVisible();
  },
);

test(
  "スマホの作業画面と一覧の上部で利用枠の詳細を開き再取得する",
  { tag: "@phone" },
  async ({ page, registeredApp: app, clientPlatform }) => {
    const usage = await journey(page, app, true);
    await app.back(page);
    await expect(page.locator(".status-bar")).toHaveCount(0);
    await showMobileListAfterReload(page, clientPlatform);
    await expect(page.locator('[data-iori-view="mobile-list"]')).toBeVisible();
    await expect(usage).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("button", { name: "Quick Open", exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await usage.tap();
    await expect(
      page.getByRole("dialog", { name: "Usage", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("50% used", { exact: true })).toBeVisible();
  },
);

test(
  "スマホで切断が続くと再接続の操作を表示し、接続後に閉じる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, true);
    const banner = page.locator('[data-iori-state="disconnected"]');
    await expect(banner).toHaveCount(0);
    await app.host.stop();
    await expect(banner).toBeInViewport({ ratio: 1, timeout: 10_000 });
    await banner.getByRole("button", { name: "Reconnect", exact: true }).tap();
    await app.host.start();
    await expect(banner).toHaveCount(0);
    await expect(
      page.getByRole("navigation", { name: "Workspace" }),
    ).toBeVisible();
  },
);

test(
  "スマホで戻る操作が利用枠のポップオーバーだけを閉じる",
  { tag: "@phone" },
  async ({ page, registeredApp: app, clientPlatform }) => {
    const usage = await journey(page, app, true);
    const heading = page.getByRole("heading", {
      name: "Usage test",
      exact: true,
    });
    const underlyingScreen = screenAfterReload(page, clientPlatform);
    await expect(heading).toBeVisible();
    await expect(underlyingScreen).toBeVisible();
    await app.back(page);
    await expect(heading).toBeHidden();
    await expect(usage).toBeVisible();
    await expect(underlyingScreen).toBeVisible();
  },
);

test(
  "使用0%の利用枠をステータスバーのグラフに出さず、ポップオーバーには出す",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await page.goto(app.url);
    await openFolder(page, app, false);
    const uploadId = randomUUID();
    const script = `console.log(JSON.stringify({
      windows: [
        { name: "Gemini", remaining: 75, minutes: 300 },
        { name: "Gemini", remaining: 40, minutes: 10080 },
        { name: "Claude", remaining: 100, minutes: 300 },
        { name: "Claude", remaining: 100, minutes: 10080 },
        { name: "Argon", remaining: 100, minutes: 10080 }
      ]
    }));`;
    await app.request("cli.definition.file.write", {
      uploadId,
      first: true,
      data: Buffer.from(script).toString("base64"),
    });
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "usage-filter-test",
        name: "Usage filter",
        command: { shell: "node --version" },
        usage: { script: "usage.mjs" },
      }),
      files: [{ name: "usage.mjs", uploadId }],
    });
    await page.reload();
    const usage = page.getByRole("button", { name: /Usage filter usage/ });
    await expect(usage).toBeVisible();
    await expect(usage.locator(".usage-mini-graphs > *")).toHaveCount(2);
    await usage.click();
    await expect(
      page.getByRole("heading", { name: "Usage filter", exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/Gemini 5h/)).toBeVisible();
    await expect(page.getByText(/Gemini 7d/)).toBeVisible();
    await expect(page.getByText(/Claude 5h/)).toBeVisible();
    await expect(page.getByText(/Claude 7d/)).toBeVisible();
    await expect(page.getByText(/Argon 7d/)).toBeVisible();
  },
);

test(
  "ポップオーバーからステータスバーに表示する利用枠を選び再読み込み後も維持する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, false);
    const uploadId = randomUUID();
    const script = `console.log(JSON.stringify({
      windows: [
        { remaining: 25, minutes: 300 },
        { remaining: 80, minutes: 10080 },
        { name: "Sonnet", remaining: 100, minutes: 10080 }
      ]
    }));`;
    await app.request("cli.definition.file.write", {
      uploadId,
      first: true,
      data: Buffer.from(script).toString("base64"),
    });
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "usage-select-test",
        name: "Usage select",
        command: { shell: "node --version" },
        usage: { script: "usage.mjs" },
      }),
      files: [{ name: "usage.mjs", uploadId }],
    });
    await page.reload();

    const usage = page.getByRole("button", { name: /Usage select usage/ });
    await expect(usage).toBeVisible();
    await expect(usage).toHaveAccessibleName(/75%/);
    await expect(usage.locator(".usage-mini-graphs > *")).toHaveCount(2);

    await usage.click();
    const heading = page.getByRole("heading", {
      name: "Usage select",
      exact: true,
    });
    await expect(heading).toBeVisible();

    const picker = page.getByRole("button", {
      name: "Usage limit in status bar",
      exact: true,
    });
    await picker.click();
    await page.getByRole("menuitemradio", { name: "7d", exact: true }).click();

    await expect(page.getByRole("menu")).toBeHidden();
    await expect(heading).toBeVisible();
    await expect(usage).toHaveAccessibleName(/20%/);

    await page.reload();
    await expect(usage).toBeVisible();
    await expect(usage).toHaveAccessibleName(/20%/);

    await usage.click();
    await expect(heading).toBeVisible();
    await picker.click();
    await page
      .getByRole("menuitemradio", { name: "Sonnet 7d", exact: true })
      .click();

    await expect(page.getByRole("menu")).toBeHidden();
    await expect(heading).toBeVisible();
    await expect(usage).toHaveAccessibleName(/0%/);
    await expect(usage.locator(".usage-mini-graphs > *")).toHaveCount(3);

    await picker.click();
    await page
      .getByRole("menuitemradio", {
        name: "Auto (lowest remaining)",
        exact: true,
      })
      .click();

    await expect(page.getByRole("menu")).toBeHidden();
    await expect(heading).toBeVisible();
    await expect(usage).toHaveAccessibleName(/75%/);
    await expect(usage.locator(".usage-mini-graphs > *")).toHaveCount(2);
  },
);

test(
  "ポップオーバーで理想値と消費ペース超過の差・予測残り時間を表示する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, false);
    const uploadId = randomUUID();
    const script = `const now = Date.now();
const minute = 60_000;
console.log(JSON.stringify({
  windows: [
    { name: "Fast", remaining: 80, minutes: 10080, resetsAt: now + 6 * 1440 * minute },
    { name: "Safe", remaining: 90, minutes: 10080, resetsAt: now + 6 * 1440 * minute },
    { name: "Early", remaining: 95, minutes: 10080, resetsAt: now + (10080 - 10) * minute },
    { name: "Empty", remaining: 0, minutes: 300, resetsAt: now + 180 * minute }
  ]
}));`;
    await app.request("cli.definition.file.write", {
      uploadId,
      first: true,
      data: Buffer.from(script).toString("base64"),
    });
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "usage-pace-test",
        name: "Usage pace",
        command: { shell: "node --version" },
        usage: { script: "usage.mjs" },
      }),
      files: [{ name: "usage.mjs", uploadId }],
    });
    await page.reload();

    const usage = page.getByRole("button", { name: /Usage pace usage/ });
    await expect(usage).toBeVisible();
    await usage.click();
    await expect(
      page.getByRole("heading", { name: "Usage pace", exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/Fast 7d/)).toBeVisible();
    await expect(page.getByText(/Safe 7d/)).toBeVisible();
    await expect(page.getByText(/Early 7d/)).toBeVisible();
    await expect(page.getByText(/Empty 5h/)).toBeVisible();
    await expect(
      page.getByText("Ideal 14%", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText("+6% · Runs out in ~4d 0h", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("+5%", { exact: true })).toBeVisible();
    await expect(page.getByText(/Runs out in/)).toHaveCount(1);
    await expect(page.getByText(/^[+-]\d+%/)).toHaveCount(2);
  },
);

async function saveUsageDefinition(
  app: App,
  id: string,
  name: string,
  script: string,
) {
  const uploadId = randomUUID();
  await app.request("cli.definition.file.write", {
    uploadId,
    first: true,
    data: Buffer.from(script).toString("base64"),
  });
  await app.request("cli.definition.save", {
    definition: JSON.stringify({
      schema: 1,
      id,
      name,
      command: { shell: "node --version" },
      usage: { script: "usage.mjs" },
    }),
    files: [{ name: "usage.mjs", uploadId }],
  });
}

test(
  "クレジットのみのCLIもステータスバーから上限額を確認できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, false);
    await saveUsageDefinition(
      app,
      "usage-currency",
      "Usage currency",
      `console.log(JSON.stringify({
        windows: [],
        credits: { unit: "currency", currency: "USD", used: 0, limit: 10 }
      }));`,
    );
    await page.reload();
    const usage = page.getByRole("button", { name: /Usage currency usage/ });
    await expect(usage).toBeVisible();
    await usage.click();
    await expect(
      page.getByRole("heading", { name: "Usage currency", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Credits", { exact: true })).toBeVisible();
    await expect(
      page.getByText("$0.00 / $10.00", { exact: true }),
    ).toBeVisible();
  },
);

test(
  "ポップオーバーでクレジット残数とレート制限リセットの回数・期限を確認できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, false);
    await saveUsageDefinition(
      app,
      "usage-balance",
      "Usage balance",
      `console.log(JSON.stringify({
        windows: [{ remaining: 75, minutes: 300 }],
        credits: { unit: "credits", remaining: 64190 },
        bankedResets: {
          availableCount: 2,
          nextExpiresAt: Date.now() + (7 * 1440 + 18 * 60 + 30) * 60000
        }
      }));`,
    );
    await page.reload();
    const usage = page.getByRole("button", { name: /Usage balance usage/ });
    await expect(usage).toBeVisible();
    await usage.click();
    await expect(
      page.getByRole("heading", { name: "Usage balance", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Credits", { exact: true })).toBeVisible();
    await expect(
      page.getByText("64,190 credits available", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("2 rate limit resets available", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Next expires in 7d 18h", { exact: true }),
    ).toBeVisible();
  },
);

test(
  "スマホで上部に表示するCLIを選ぶとほかのCLIの残量が0%でも選択を保ち、自動に戻すと警告を優先する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, true);
    await saveUsageDefinition(
      app,
      "usage-codex",
      "Codex",
      `console.log(JSON.stringify({ windows: [
        { remaining: 0, minutes: 300 },
        { remaining: 80, minutes: 10080 },
        { remaining: 20, minutes: 43200 }
      ] }));`,
    );
    await saveUsageDefinition(
      app,
      "usage-antigravity",
      "Antigravity",
      `console.log(JSON.stringify({ windows: [{ remaining: 65, minutes: 300 }] }));`,
    );
    await page.reload();
    const header = mobileUsageHeader(page);
    const codex = header.getByRole("button", { name: /Codex usage/ });
    const antigravity = header.getByRole("button", {
      name: /Antigravity usage/,
    });
    await expect(codex).toHaveText("100%");
    await codex.tap();
    const popup = page.getByRole("dialog", { name: "Usage", exact: true });
    const picker = popup.getByRole("button", { name: /Show in header/ });
    await expect(picker).toBeVisible();
    await picker.tap();
    await page.getByRole("menuitemradio", { name: "Antigravity" }).tap();
    await expect(antigravity).toHaveText("35%");
    const warning = antigravity.getByRole("img", {
      includeHidden: true,
      name: /Failed|Attention/,
    });
    await expect(warning).toBeVisible();
    await expect(warning).toHaveAttribute("aria-label", "Failed");
    await expect(antigravity).toHaveAccessibleDescription(
      "Codex usage 5h 100% used",
    );
    await expect(popup.getByText("100% used", { exact: true })).toBeVisible();
    await page.reload();
    await expect(antigravity).toHaveText("35%");
    await antigravity.tap();
    const pin = popup.getByRole("button", { name: "Pin", exact: true });
    const selectWindow = async (name: string) => {
      await pin.tap();
      const choice = page.getByRole("menuitemradio", { name, exact: true });
      await choice.tap();
      await expect(choice).toBeHidden();
    };
    await selectWindow("7d");
    await expect(warning).toHaveCount(0);
    await expect(antigravity).not.toHaveAttribute("aria-description");

    await selectWindow("30d");
    await expect(warning).toBeVisible();
    await expect(warning).toHaveAttribute("aria-label", "Attention");
    await expect(antigravity).toHaveAccessibleDescription(
      "Codex usage 30d 80% used",
    );

    await selectWindow("Auto (lowest remaining)");
    await picker.tap();
    await page
      .getByRole("menuitemradio", { name: "Auto (lowest remaining)" })
      .tap();
    await expect(codex).toHaveText("100%");
  },
);

test(
  "スマホで同じCLIの別の枠が残量0%になってもピン留めした枠を表示し、自動に戻すと残量が最少の枠を表示する",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await app.open(page);
    await openFolder(page, app, true);
    const file = join(app.folder, "remaining");
    await writeFile(file, "25");
    await saveUsageDefinition(
      app,
      "usage-limits",
      "Limits",
      `import { readFileSync } from "node:fs";
      const remaining = Number(readFileSync(${JSON.stringify(file)}, "utf8"));
      console.log(JSON.stringify({windows: [{remaining, minutes: 300}, {remaining: 80, minutes: 10080}]}));`,
    );
    await saveUsageDefinition(
      app,
      "usage-credits",
      "Balance",
      `console.log(JSON.stringify({
        windows: [],
        credits: { unit: "credits", remaining: 500 },
        bankedResets: { availableCount: 2 }
      }));`,
    );
    await page.reload();
    const header = mobileUsageHeader(page);
    const usage = header.getByRole("button", { name: /Limits usage/ });
    await expect(usage).toHaveText("75%");
    await expect(usage).toBeInViewport({ ratio: 1 });
    await usage.tap();
    const popup = page.getByRole("dialog", { name: "Usage", exact: true });
    await expect(popup.getByText("500 credits available")).toBeVisible();
    await expect(
      popup.getByText("2 rate limit resets available"),
    ).toBeVisible();
    const pin = popup.getByRole("button", { name: "Pin", exact: true });
    await pin.tap();
    const week = page.getByRole("menuitemradio", { name: "7d", exact: true });
    await week.tap();
    await expect(week).toBeHidden();
    await expect(usage).toHaveText("20%");
    await app.back(page);
    await expect(popup).toBeHidden();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(usage).toBeInViewport({ ratio: 1 });
    await usage.tap();
    await expect(popup).toBeInViewport({ ratio: 1 });
    await writeFile(file, "0");
    await popup.getByRole("button", { name: "Refresh usage" }).tap();
    await expect(popup.getByText("100% used", { exact: true })).toBeVisible();
    await expect(usage).toHaveText("20%");
    await expect(usage).toHaveAccessibleName("Limits usage 7d 20% used");
    await pin.tap();
    await expect(week).toBeChecked();
    await page
      .getByRole("menuitemradio", { name: "Auto (lowest remaining)" })
      .tap();
    await expect(usage).toHaveText("100%");
    await expect(usage).toHaveAccessibleName("Limits usage 5h 100% used");
  },
);
