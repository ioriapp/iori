import type { Page } from "@playwright/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { png } from "./support/reading.ts";
import {
  test,
  expect,
  openFolder,
  visibleTerminal,
  terminalId,
  sendLine,
  type App,
} from "./fixtures/test.ts";

const modes = [
  {
    tag: "@desktop",
    mobile: false,
    direction: -1,
    resize: async (page: Page) => {
      const divider = page.getByRole("separator", {
        name: "Resize sidebar",
        exact: true,
      });
      const box = (await divider.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 180, box.y + box.height / 2);
      await page.mouse.up();
    },
  },
  {
    tag: "@phone",
    mobile: true,
    direction: 1,
    resize: async (page: Page) => {
      const width = page.getByRole("button", {
        name: "Desktop width",
        exact: true,
      });
      await width.tap();
      await expect(
        page.getByRole("button", { name: "Device width", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
    },
  },
];
async function newTab(page: Page, mobile: boolean) {
  const button = page.getByRole("button", { name: "New tab", exact: true });
  if (mobile) await button.tap();
  else await button.click();
  return mobile
    ? page.getByRole("dialog")
    : page.locator('[data-iori-view="workspace-start"]');
}
async function reopen(page: Page, id: string, mobile: boolean) {
  if (mobile)
    await page.getByRole("button", { name: "Back to list", exact: true }).tap();
  await page.locator(`[data-iori-terminal-row="${id}"]`).click();
  await expect(visibleTerminal(page)).toHaveAttribute(
    "data-iori-terminal-id",
    id,
  );
}
function journey(mode: (typeof modes)[number]) {
  return async ({
    page,
    registeredApp: app,
  }: {
    page: Page;
    registeredApp: App;
  }) => {
    await app.open(page);
    await openFolder(page, app, mode.mobile);
    const picker = await newTab(page, mode.mobile);
    await picker.getByRole("button", { name: "Bash", exact: true }).click();
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await sendLine(
      terminal,
      "printf 'BEFORE:%s\\n' retained; /usr/bin/stty size",
    );
    const before = await app.terminalText(
      id,
      /BEFORE:retained\r?\n(?:\x1b\[[0-9;?]*[a-zA-Z])*\d+ \d+/,
    );
    const oldCols = Number(before.match(/\r?\n(\d+) (\d+)\r?\n/)?.[2]);
    expect(oldCols).toBeGreaterThan(0);
    await mode.resize(page);
    const newCols = await app.waitForTerminalResize(
      terminal,
      id,
      oldCols,
      mode.direction,
    );
    expect(newCols).toBeGreaterThan(0);
    expect((newCols - oldCols) * mode.direction).toBeGreaterThan(0);
    await newTab(page, mode.mobile);
    await picker.getByRole("button", { name: "sh", exact: true }).click();
    await expect(page.locator(`[data-iori-terminal-id="${id}"]`)).toBeHidden();
    await reopen(page, id, mode.mobile);
    await sendLine(visibleTerminal(page), "printf 'CONTINUED:%s\\n' retained");
    const output = await app.terminalText(id, "CONTINUED:retained");
    expect(output).toContain("BEFORE:retained");
  };
}
test(
  "Terminalの幅とタブを変えても出力を保持し続けて入力する",
  { tag: "@desktop" },
  journey(modes[0]),
);
test(
  "スマホでTerminalの幅とタブを変えても出力を保持し続けて入力する",
  { tag: "@phone" },
  journey(modes[1]),
);

const linkedFileBody = "Content of the linked file";

for (const { title, path, fragment, tab, content } of [
  {
    title: "Terminalのファイルリンクから作業ディレクトリ外のファイルを開く",
    path: "../external notes.md",
    fragment: "",
    tab: "external notes.md",
    content: (page: Page) => page.getByText(linkedFileBody),
  },
  {
    title: "TerminalのファイルリンクからFilesで指定した行を開く",
    path: "notes.md",
    fragment: "#L3-L5",
    tab: "Files",
    content: (page: Page) =>
      page
        .locator('[data-iori-part="markdown-rendered"]')
        .getByText(linkedFileBody)
        .and(page.locator('[data-iori-markdown-highlight="true"]')),
  },
]) {
  test(title, { tag: "@desktop" }, async ({ page, registeredApp: app }) => {
    await app.files({ [path]: `# Notes\n\n${linkedFileBody}\n` });
    await app.open(page);
    await openFolder(page, app);
    const picker = await newTab(page, false);
    await picker.getByRole("button", { name: "Bash" }).click();
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    const uri = pathToFileURL(resolve(app.folder, path)).href + fragment;
    // Put the linked label at the top left of the terminal screen.
    await sendLine(
      terminal,
      `printf '\\033[2J\\033[H\\033]8;;%s\\007Open document\\033]8;;\\007\\n' '${uri}'`,
    );
    await app.terminalText(id, `\x1b]8;;${uri}\x07Open document\x1b]8;;\x07`);
    await expect(terminal.getByRole("textbox")).toBeFocused();
    await terminal.locator(".xterm-screen").click({ position: { x: 1, y: 1 } });
    await expect(
      page.getByRole("tab", { name: tab, exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(content(page)).toBeVisible();
  });
}

test(
  "Terminalのワークスペース内フォルダーリンクからFilesで対象フォルダーを展開する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await mkdir(join(app.folder, ".local/shots/review"), { recursive: true });
    await app.files({
      ".local/shots/review/summary.md": "# Review Summary\n",
    });
    await writeFile(join(app.folder, ".local/shots/review/shot-1.png"), png);
    await app.open(page);
    await openFolder(page, app);
    const picker = await newTab(page, false);
    await picker.getByRole("button", { name: "Bash" }).click();
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await sendLine(
      terminal,
      "printf '\\033[2J\\033[H%s\\n' '.local/shots/review/ is ready.'",
    );
    await app.terminalText(id, ".local/shots/review/ is ready.");
    await expect(terminal.getByRole("textbox")).toBeFocused();
    const screen = terminal.locator(".xterm-screen");
    await screen.hover({ position: { x: 1, y: 1 } });
    await expect(screen).toHaveClass(/xterm-cursor-pointer/);
    await screen.click({ position: { x: 1, y: 1 } });
    await expect(
      page.getByRole("tab", { name: "Files", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("treeitem", { name: "review", exact: true }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(
      page.getByRole("treeitem", { name: "shot-1.png", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("treeitem", { name: "summary.md", exact: true }),
    ).toBeVisible();
  },
);

test(
  "Terminalのワークスペース外フォルダーリンクから一時タブを開き重複させずに再利用する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const externalDir = await mkdtemp(join(tmpdir(), "iori-external-folder-"));
    try {
      await writeFile(join(externalDir, "preview.png"), png);
      await writeFile(
        join(externalDir, "readme.txt"),
        "External folder readme\n",
      );
      const externalName = basename(externalDir);
      await app.open(page);
      await openFolder(page, app);
      await expect(page.locator("[data-iori-worktree-path]")).toHaveCount(1);
      const picker = await newTab(page, false);
      await picker.getByRole("button", { name: "Bash" }).click();
      const terminal = visibleTerminal(page);
      const id = await terminalId(terminal);
      await sendLine(
        terminal,
        `printf '\\033[2J\\033[H%s/ is ready.\\n' '${externalDir}'`,
      );
      await app.terminalText(id, `${externalDir}/ is ready.`);
      await expect(terminal.getByRole("textbox")).toBeFocused();
      const screen = terminal.locator(".xterm-screen");
      await screen.hover({ position: { x: 1, y: 1 } });
      await expect(screen).toHaveClass(/xterm-cursor-pointer/);
      await screen.click({ position: { x: 1, y: 1 } });

      const folderTab = page.getByRole("tab", {
        name: externalName,
        exact: true,
      });
      await expect(folderTab).toHaveAttribute("aria-selected", "true");
      await expect(folderTab).toHaveAttribute("title", externalDir);
      await expect(page.locator("[data-iori-worktree-path]")).toHaveCount(1);
      await expect(
        page.getByRole("treeitem", { name: "preview.png", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("treeitem", { name: "readme.txt", exact: true }),
      ).toBeVisible();

      await page
        .getByRole("treeitem", { name: "readme.txt", exact: true })
        .click();
      await expect(page.getByText("External folder readme")).toBeVisible();
      await page
        .getByRole("treeitem", { name: "preview.png", exact: true })
        .click();
      await expect(page.locator('[data-iori-part="file-image"]')).toBeVisible();

      await page.locator('[role="tab"][data-iori-tab-kind="terminal"]').click();
      await expect(terminal.getByRole("textbox")).toBeFocused();
      await screen.hover({ position: { x: 12, y: 4 } });
      await expect(screen).toHaveClass(/xterm-cursor-pointer/);
      await screen.click({ position: { x: 12, y: 4 } });
      await expect(folderTab).toHaveCount(1);
      await expect(folderTab).toHaveAttribute("aria-selected", "true");
    } finally {
      await rm(externalDir, { recursive: true, force: true });
    }
  },
);

test(
  "開始タブからの起動待ち中に別のタブへ切り替えたときは起動完了後も現在のタブを奪わない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, false);
    const picker = await newTab(page, false);
    await picker.getByRole("button", { name: "Bash", exact: true }).click();
    const id = await terminalId(visibleTerminal(page));

    await newTab(page, false);
    await app.faults.hold("terminal.create");
    await picker.getByRole("button", { name: "sh", exact: true }).click();
    await reopen(page, id, false);
    await app.faults.clear();

    await expect(
      page.getByRole("tab", { name: "sh", exact: true }),
    ).toHaveAttribute("aria-selected", "false");
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      id,
    );
  },
);
