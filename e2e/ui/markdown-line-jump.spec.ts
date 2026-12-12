import type { Page } from "@playwright/test";
import { launch } from "./fixtures/journeys.ts";
import {
  expect,
  openFolder,
  sendLine,
  terminalId,
  test,
  visibleTerminal,
  type App,
} from "./fixtures/test.ts";
import { openReading, repository } from "./support/reading.ts";

// Long paragraphs put the target outside the initial viewport without adding source lines.
const paragraph =
  "Read the project notes before reviewing the changes. ".repeat(30);
const notes = [
  "# Project notes",
  "",
  paragraph,
  "",
  paragraph,
  "",
  paragraph,
  "",
  "<!-- review -->",
  "## Review checklist",
  "",
  "Review the latest changes.",
  "Start with the release notes.",
  "",
  "- Read the guide",
  "- Run the tests",
  "",
  "```sh",
  "pnpm test",
  "```",
  "",
  "## Next steps",
  "",
  paragraph,
];
const markdown = { "notes.md": notes.join("\n") };
const highlight = '[data-iori-markdown-highlight="true"]';

async function followLink(page: Page, app: App, path: string) {
  await launch(page, app.cliId);
  const terminal = visibleTerminal(page);
  const id = await terminalId(terminal);
  await app.terminalText(id, "ACTOR_READY");
  // The scripted CLI echoes the hook ID. Place the path at the top left of the PTY.
  const output = `\x1b[2J\x1b[H${path}`;
  await sendLine(
    terminal,
    JSON.stringify({ id: output, hook: "UserPromptSubmit" }),
  );
  await app.terminalText(id, output);
  await expect(terminal.getByRole("textbox")).toBeFocused();
  const screen = terminal.locator(".xterm-screen");
  const position = { x: 26, y: 10 };
  await screen.hover({ position });
  await expect(screen).toHaveClass(/xterm-cursor-pointer/);
  await screen.click({ position });
}

function highlightedHeading(page: Page) {
  return page
    .locator('[data-iori-part="markdown-rendered"]')
    .getByRole("heading", { name: "Review checklist" })
    .and(page.locator(highlight));
}

function selectedLines(page: Page) {
  return page.locator('[data-iori-view="file-editor"] [data-selected="true"]');
}

test(
  "TerminalからMarkdownの行範囲へ移動し、ソース表示に切り替えても選択を保つ",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.files(markdown);
    await app.open(page);
    await openFolder(page, app);
    await followLink(page, app, "notes.md:10-20");
    await expect(highlightedHeading(page)).toBeInViewport();
    await expect(
      page.locator('[data-iori-scroll="file-markdown"]'),
    ).not.toHaveJSProperty("scrollTop", 0);
    await expect(page.locator(`pre${highlight}`)).toContainText("pnpm test");
    await page.getByRole("button", { name: "Show source" }).click();
    await expect(selectedLines(page)).toHaveText(notes.slice(9, 20));
    await expect(selectedLines(page).first()).toBeInViewport();
  },
);

test(
  "TerminalからMarkdownの1行を開くと整形表示で該当の見出しを強調する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.files(markdown);
    await app.open(page);
    await openFolder(page, app);
    await followLink(page, app, "notes.md:10");
    await expect(highlightedHeading(page)).toBeInViewport();
    await expect(page.locator(highlight)).toHaveText("Review checklist");
  },
);

test(
  "ソース表示のMarkdownをTerminalから開くと指定した行範囲を選択する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.files(markdown);
    await openReading(page, app, false, "files");
    await page.getByRole("treeitem", { name: "notes.md" }).click();
    await page.getByRole("button", { name: "Show source" }).click();
    await expect(page.locator('[data-iori-view="file-editor"]')).toBeVisible();
    await followLink(page, app, "notes.md:10-20");
    await expect(selectedLines(page)).toHaveText(notes.slice(9, 20));
    await expect(selectedLines(page).first()).toBeInViewport();
  },
);

test(
  "Terminalからコードファイルの行範囲を開くと開始行から終了行まで選択する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const code = Array.from(
      { length: 30 },
      (_, i) => `const value${i + 1} = ${i + 1};`,
    );
    await app.files({ "sample.ts": code.join("\n") });
    await app.open(page);
    await openFolder(page, app);
    await followLink(page, app, "sample.ts:10-20");
    await expect(selectedLines(page)).toHaveText(code.slice(9, 20));
    await expect(selectedLines(page).first()).toBeInViewport();
  },
);

test(
  "ワークスペース全文検索の一致行へMarkdownの整形表示で移動する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files(markdown);
    await openReading(page, app, false, "files");
    await page.keyboard.press("Control+Shift+f");
    const search = page.locator('[data-iori-view="workspace-search"]');
    await search
      .getByRole("textbox", { name: "Search in workspace" })
      .fill("Review checklist");
    await search.locator('[data-iori-action="workspace-search-match"]').click();
    await expect(highlightedHeading(page)).toBeInViewport();
  },
);
