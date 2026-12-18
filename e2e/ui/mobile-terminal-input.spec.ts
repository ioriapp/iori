import { swipeToEarlierOutput } from "./fixtures/browser.ts";
import type { Page } from "@playwright/test";
import {
  test,
  expect,
  openFolder,
  visibleTerminal,
  terminalId,
  sendLine,
  type App,
} from "./fixtures/test.ts";

async function openBatchInput(page: Page, app: App) {
  await app.open(page);
  await openFolder(page, app, true);
  await page.getByRole("button", { name: "New tab", exact: true }).tap();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: app.cliId, exact: true })
    .tap();
  const terminal = visibleTerminal(page);
  const id = await terminalId(terminal);
  await app.terminalText(id, "ACTOR_READY");
  const input = page.getByRole("textbox", {
    name: "Type a message…",
    exact: true,
  });
  return { terminal, id, input };
}

test(
  "スマホでまとめて入力に長文を書いても画面の高さに合わせて出力が残る",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const { terminal, input } = await openBatchInput(page, app);
    const output = terminal.locator('[data-iori-part="terminal-screen"]');
    await expect(input).toHaveCSS("resize", "none");
    await input.fill("one\ntwo");
    const twoLines = (await input.boundingBox())!.height;
    await input.fill("one\ntwo\nthree\nfour\nfive");
    const fiveLines = (await input.boundingBox())!.height;
    expect(fiveLines).toBeGreaterThan(twoLines);
    await input.fill("draft\n".repeat(30));
    await expect(input).toHaveCSS("overflow-y", "auto");
    expect((await input.boundingBox())!.height).toBeLessThanOrEqual(fiveLines);
    await page.setViewportSize({ width: 390, height: 390 });
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(output).toBeInViewport({ ratio: 1 });
    expect((await input.boundingBox())!.height).toBeLessThanOrEqual(twoLines);
    expect((await output.boundingBox())!.height).toBeGreaterThan(twoLines);
  },
);

test(
  "スマホのまとめて入力とキーの帯からCLIへ送る",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const { terminal, id, input } = await openBatchInput(page, app);
    const message = JSON.stringify({ id: "batch", hook: "UserPromptSubmit" });
    await input.fill(message);
    await page.getByRole("button", { name: "Expand input", exact: true }).tap();
    const expanded = page
      .getByRole("dialog")
      .getByRole("textbox", { name: "Type a message…", exact: true });
    await expect(expanded).toHaveValue(message);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close", exact: true })
      .tap();
    await expect(input).toHaveValue(message);
    await page.getByRole("button", { name: "Send", exact: true }).tap();
    await expect(input).toHaveValue("");
    await app.terminalText(id, "ACTOR_HOOK:batch");
    await app.input(id, JSON.stringify({ id: "band", hook: "Stop" }));
    await terminal.locator('[data-iori-key="enter"]').tap();
    await app.terminalText(id, "ACTOR_HOOK:band");
  },
);

test(
  "スマホでTerminalの過去の出力をスワイプし最新へ戻る",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, true);
    await page.getByRole("button", { name: "New tab", exact: true }).tap();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Bash", exact: true })
      .tap();
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, /[$#] /);
    await sendLine(
      terminal,
      "for i in {1..100}; do printf 'PAST_OUTPUT_%s\\n' \"$i\"; done; printf 'LATEST_OUTPUT\\n'",
    );
    await app.terminalText(id, /LATEST_OUTPUT\r?\n/);
    const latest = page.getByRole("button", {
      name: "Jump to latest",
      exact: true,
    });
    await expect(latest).toHaveCount(0);
    await swipeToEarlierOutput(
      terminal.locator('[data-iori-part="terminal-screen"]'),
    );
    await expect(latest).toBeVisible();
    await latest.tap();
    await expect(latest).toHaveCount(0);
  },
);
