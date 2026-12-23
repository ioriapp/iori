import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  expect,
  openFolder,
  terminalId,
  test as base,
  visibleTerminal,
} from "./fixtures/test.ts";
import { git, repository } from "./support/reading.ts";

const test = base.extend<{ claudeConfigDir: string }>({
  claudeConfigDir: async ({}, use) => {
    await using config = await mkdtempDisposable(
      join(tmpdir(), "iori-ui-claude-"),
    );
    await use(config.path);
  },
  hostEnvironment: async ({ claudeConfigDir }, use) => {
    await use({
      CLAUDE_CONFIG_DIR: claudeConfigDir,
      OPENCODE_DB: join(claudeConfigDir, "opencode.db"),
    });
  },
});

async function writeSession(
  config: string,
  cwd: string,
  sessionId: string,
  title: string,
) {
  const project = join(config, "projects", cwd.replace(/[^a-zA-Z0-9-]/gu, "-"));
  await mkdir(project, { recursive: true });
  const record = {
    type: "user",
    sessionId,
    cwd,
    message: { role: "user", content: title },
  };
  await writeFile(
    join(project, sessionId + ".jsonl"),
    JSON.stringify(record) + "\n",
  );
}

const mainTitle = "Review the release checklist";
const linkedTitle = "Review the search changes";
const linkedSession = "search-review";

async function installCli(folder: string, command: string, version: string) {
  await writeFile(
    join(dirname(folder), "bin", command),
    `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log(${JSON.stringify(version)});
} else if (process.stdin.isTTY && !args.includes("-p")) {
  console.log(args.join(" "));
  process.stdin.resume();
}
`,
    { mode: 0o755 },
  );
}

test.beforeEach(async ({ registeredApp: app, claudeConfigDir }) => {
  await installCli(app.folder, "claude", "2.1.0 (Claude Code)");
  await writeSession(claudeConfigDir, app.folder, "release-review", mainTitle);
});

test(
  "最近使ったフォルダーの同じ行に Claude Code と OpenCode のアイコンと読み上げ用の名前を表示し、OpenCode の会話を再開できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app, claudeConfigDir }) => {
    await installCli(app.folder, "opencode", "2.4.4");
    using db = new DatabaseSync(join(claudeConfigDir, "opencode.db"));
    db.exec(`CREATE TABLE session_v2 (
      id TEXT PRIMARY KEY, directory TEXT, title TEXT, time_updated INTEGER,
      time_created INTEGER, parent_id TEXT, time_archived INTEGER, workspace_id TEXT
    )`);
    const title = "Review the migration";
    db.prepare(
      "INSERT INTO session_v2 (id, directory, title, time_updated) VALUES (?, ?, ?, ?)",
    ).run("migration-review", app.folder, title, Date.now());

    await app.open(page);
    await page.getByRole("button", { name: "Add folder", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Add folder" });
    const row = picker.getByRole("button", { name: app.folder });
    await expect(row).toHaveAccessibleName(/Claude Code/);
    await expect(row).toHaveAccessibleName(/OpenCode/);
    for (const name of ["Claude Code", "OpenCode"]) {
      const icon = row.getByTitle(name, { exact: true }).locator("img");
      await expect(icon.filter({ visible: true })).toBeVisible();
    }
    await row.click();
    const start = page.locator('[data-iori-view="workspace-start"]');
    await start.getByText(title, { exact: true }).click();
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "--standalone --session migration-review");
  },
);

test(
  "最近の CLI フォルダーから linked worktree の会話を再開し、同じ会話を選ぶと既存タブへ戻る",
  { tag: "@desktop" },
  async ({ page, registeredApp: app, claudeConfigDir }) => {
    const linked = join(dirname(app.folder), "search-worktree");
    await repository(app.folder);
    git(app.folder, "worktree", "add", "-b", "search", linked);
    await writeSession(claudeConfigDir, linked, linkedSession, linkedTitle);

    await app.open(page);
    const addFolder = page.getByRole("button", {
      name: "Add folder",
      exact: true,
    });
    await addFolder.click();
    const picker = page.getByRole("dialog", { name: "Add folder" });
    const suggestion = picker
      .locator("[data-iori-suggested-folder]")
      .filter({ hasText: linked });
    await expect(suggestion).toBeVisible();
    await picker.getByRole("tab", { name: "Browse", exact: true }).click();
    await expect(
      picker.getByRole("combobox", { name: "Folder path" }),
    ).toBeVisible();
    await picker.getByRole("button", { name: "Cancel" }).click();
    await addFolder.click();
    await expect(
      picker.getByRole("tab", { name: "Browse", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await picker
      .getByRole("tab", { name: "Recent folders", exact: true })
      .click();
    await picker
      .getByRole("searchbox", { name: "Search recent folders" })
      .fill(join(dirname(app.folder), "search-w"));
    await expect(
      picker.getByRole("option", { name: "search-worktree", exact: true }),
    ).toBeVisible();
    await picker.getByRole("button", { name: "Cancel" }).click();
    await addFolder.click();
    await expect(suggestion).toBeVisible();
    await suggestion.click();
    await expect(
      page.locator("[data-iori-current-worktree-path]"),
    ).toHaveAttribute("data-iori-current-worktree-path", linked);

    const start = page.locator('[data-iori-view="workspace-start"]');
    const conversation = page
      .locator("[data-iori-external-session]")
      .filter({ hasText: linkedTitle });
    await expect(
      start.getByText("Recent conversations", { exact: true }),
    ).toBeVisible();
    await expect(start.locator(conversation)).toBeVisible();
    await expect(start.getByText(mainTitle, { exact: true })).toBeHidden();
    await start.locator(conversation).click();
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, `--resume ${linkedSession}`);

    const newTab = page.getByRole("button", { name: "New tab", exact: true });
    await newTab.click();
    await page.locator('[data-iori-action="workspace-open-files"]').click();
    await expect(
      page.getByRole("tab", { name: "Files", exact: true, selected: true }),
    ).toBeVisible();
    await newTab.click();
    const openConversation = start.locator(conversation);
    await expect(openConversation).toContainText("Open in a terminal");
    await openConversation.click();
    await expect(terminal).toHaveAttribute("data-iori-terminal-id", id);
    await expect(terminal.getByRole("textbox")).toBeFocused();
    await expect(page.locator('[data-iori-tab-kind="terminal"]')).toHaveCount(
      1,
    );
  },
);

test(
  "開始画面で最近の会話の取得に失敗した後、再試行で会話が表示される",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await app.faults.fail("cli.sessions.list");
    await openFolder(page, app);
    const start = page.locator('[data-iori-view="workspace-start"]');
    const alert = start.getByRole("alert");
    await expect(alert).toContainText("Could not load conversations. Retry.");
    await app.faults.clear();
    await alert.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(
      start
        .locator("[data-iori-external-session]")
        .filter({ hasText: mainTitle }),
    ).toBeVisible();
    await expect(alert).toBeHidden();
  },
);

test(
  "新しいタブから初期一覧より古い会話を検索して Enter で再開できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app, claudeConfigDir }) => {
    for (let index = 0; index < 24; index++) {
      await writeSession(
        claudeConfigDir,
        app.folder,
        `later-${index}`,
        `Later conversation ${index}`,
      );
    }
    await app.open(page);
    await openFolder(page, app);
    const start = page.locator('[data-iori-view="workspace-start"]');
    await expect(
      start.getByText("Recent conversations", { exact: true }),
    ).toBeVisible();
    const search = start.getByRole("textbox", { name: "Search" });
    await search.fill(mainTitle);
    await expect(start.getByText(mainTitle, { exact: true })).toBeVisible();
    await search.press("Enter");
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "--resume release-review");

    const newTab = page.getByRole("button", { name: "New tab", exact: true });
    await newTab.click();
    await newTab.click();
    await expect(search).toBeFocused();
    await search.fill("release");
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await search.press("Escape");
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      id,
    );
    await expect(page.locator('[data-iori-tab-kind="start"]')).toHaveCount(0);
  },
);
