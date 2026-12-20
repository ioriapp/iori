import {
  test,
  expect,
  visibleTerminal,
  terminalId,
  openFolder,
} from "./fixtures/test.ts";
import { openPath, launch } from "./fixtures/journeys.ts";
import type { Page } from "@playwright/test";
import type { App, ClientPlatform } from "./fixtures/test.ts";

function readingJourney(restart: boolean) {
  return async ({
    page,
    registeredApp: app,
  }: {
    page: Page;
    registeredApp: App;
  }) => {
    await app.files({
      "reading.txt": Array.from(
        { length: 150 },
        (_, n) => `Reading line ${n + 1}`,
      ).join("\n"),
    });
    await app.open(page);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Bash");
    const id = await terminalId(visibleTerminal(page));
    await page
      .getByRole("button", { name: "Split right", exact: true })
      .click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Files", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "New tab", exact: true }),
    ).toHaveCount(2);
    await page
      .getByRole("treeitem", { name: "reading.txt", exact: true })
      .click();
    await page.getByText("Reading line 1", { exact: true }).click();
    await page.keyboard.press("Control+g");
    await page
      .getByRole("textbox", { name: "Go to line", exact: true })
      .fill("80");
    await page
      .getByRole("textbox", { name: "Go to line", exact: true })
      .press("Enter");
    const line = page.locator('[data-iori-line="80"]');
    await expect(line).toBeInViewport();
    await page.reload();
    await expect(line).toBeInViewport();
    if (restart) {
      await app.host.restart();
      await expect(
        page.locator('[data-iori-state="disconnected"]'),
      ).toHaveCount(0);
    }
    await expect(line).toBeInViewport();
    await page.getByRole("tab", { name: "Bash", exact: true }).first().click();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      id,
    );
    await expect(
      page.getByRole("button", { name: "New tab", exact: true }),
    ).toHaveCount(2);
  };
}

function draftJourney(restart: boolean) {
  return async ({
    page,
    registeredApp: app,
    clientPlatform,
  }: {
    page: Page;
    registeredApp: App;
    clientPlatform: ClientPlatform;
  }) => {
    await app.open(page);
    await openFolder(page, app, true);
    await page.getByRole("button", { name: "New tab", exact: true }).tap();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Bash", exact: true })
      .tap();
    const id = await terminalId(visibleTerminal(page));
    await page
      .getByRole("button", { name: "Switch to batch input", exact: true })
      .tap();
    const input = page.getByRole("textbox", {
      name: "Type a command…",
      exact: true,
    });
    await input.fill("printf 'DRAFT:%s\\n' retained");
    await page.reload();
    if (clientPlatform === "android")
      await page.getByRole("button", { name: /project/ }).tap();
    await expect(input).toHaveValue("printf 'DRAFT:%s\\n' retained");
    const send = page.getByRole("button", { name: "Send", exact: true });
    if (restart) {
      await app.host.restart();
      await expect(send).toBeEnabled();
      await expect(input).toHaveValue("printf 'DRAFT:%s\\n' retained");
    }
    await send.tap();
    await app.terminalText(id, "DRAFT:retained");
  };
}

test(
  "読み位置と分割配置を再読込の後も保つ",
  { tag: "@desktop" },
  readingJourney(false),
);
test(
  "読み位置と分割配置をHost再起動の後も保つ",
  { tag: "@desktop" },
  readingJourney(true),
);
test(
  "スマホの下書きを再読込の後も保つ",
  { tag: "@phone" },
  draftJourney(false),
);
test(
  "スマホの下書きをHost再起動の後も保つ",
  { tag: "@phone" },
  draftJourney(true),
);

async function batchInput(page: Page, app: App) {
  await app.open(page);
  await openFolder(page, app, true);
  await launch(page, "Bash");
  await page
    .getByRole("button", { name: "Switch to batch input", exact: true })
    .tap();
  return page.getByRole("textbox", { name: "Type a command…", exact: true });
}

test(
  "Terminalの初回受信前に送信して切断しても続けて入力した本文と一緒に戻す",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.faults.holdNative("native_terminal_open");
    const input = await batchInput(page, app);
    await input.fill("draft before open");
    await page.getByRole("button", { name: "Send", exact: true }).tap();
    await expect(input).toHaveValue("");
    await input.fill("next draft");
    await app.setOffline(true);
    await expect(input).toHaveValue("draft before open\nnext draft");
    await app.faults.clear();
  },
);

test(
  "別タブでワークスペースを開いても他のタブの下書きを保つ",
  { tag: ["@phone", "@web-only"] },
  async ({ page, context, registeredApp: app }) => {
    const input = await batchInput(page, app);
    const other = await context.newPage();
    await app.open(other);
    await expect(
      other.getByRole("button", { name: "project", exact: true }),
    ).toBeVisible();
    await input.fill("from first tab");
    await input.blur();
    await page.reload();
    await expect(input).toHaveValue("from first tab");
    await other.getByRole("button", { name: "project", exact: true }).tap();
    await expect(
      other.getByRole("textbox", { name: "Type a command…", exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(input).toHaveValue("from first tab");
  },
);
