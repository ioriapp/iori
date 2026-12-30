import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { centeredDialogFrame, longPress } from "./fixtures/browser.ts";
import {
  type App,
  expect,
  openFolder,
  sendLine,
  terminalId,
  visibleTerminal,
} from "./fixtures/test.ts";
import { createTeam, launch, openPath, sidebar } from "./fixtures/journeys.ts";
import { git, repository } from "./support/reading.ts";
import { test, installCli, writeSession } from "./support/cli-sessions.ts";

const desktop = { tag: ["@desktop", "@web-only"] };
const button = (root: Page | Locator, name: string) =>
  root.getByRole("button", { name, exact: true });
const startTab = (page: Page) =>
  page.locator('[data-iori-view="workspace-start"]');

async function measure(target: Locator) {
  await expect(target).toBeVisible();
  const { x, y, width, height } = (await target.boundingBox())!;
  return {
    y,
    center: [x + width / 2, y + height / 2] as const,
    async expectUnmoved() {
      expect(await target.boundingBox(), target.toString()).toMatchObject({
        x,
        y,
      });
    },
  };
}

async function track(...targets: Locator[]) {
  const positions = await Promise.all(targets.map(measure));
  return async () => {
    for (const position of positions) await position.expectUnmoved();
  };
}

async function prepareSessions(app: App, config: string, count: number) {
  await installCli(app.folder, "claude", "2.1.0 (Claude Code)");
  await app.request("cli.order.set", { order: ["claude", app.cliId] });
  for (let i = 1; i <= count; i++) {
    await writeSession(config, app.folder, `review-${i}`, `Review change ${i}`);
  }
}

for (const colorScheme of ["light", "dark"] as const) {
  test(
    `開始タブで会話の読み込み・展開・折りたたみ後も元の位置で2番目のCLIだけを開ける（${colorScheme}）`,
    desktop,
    async ({ page, registeredApp: app, claudeConfigDir }) => {
      await repository(app.folder);
      await prepareSessions(app, claudeConfigDir, 6);
      await app.open(page);
      await page.emulateMedia({ colorScheme });
      await app.faults.hold("cli.sessions.list");
      await openFolder(page, app);
      const start = startTab(page);
      await expect(start.getByRole("status")).toHaveText("Loading");
      await expect(page.locator("html")).toHaveCSS("color-scheme", colorScheme);

      const clis = start.locator("[data-iori-cli-id]");
      await expect(clis).toHaveText(["Claude Code", app.cliId]);
      const second = await measure(button(start, app.cliId));
      const otherControlsUnmoved = await track(
        button(start, "Claude Code"),
        button(start, "Bash"),
        button(start, "Issues"),
        button(start, "Teams Edit"),
        button(start, "Commands Edit"),
        start.getByRole("textbox", { name: "Search" }),
      );
      const expectUnmoved = async () => {
        await second.expectUnmoved();
        await otherControlsUnmoved();
      };
      await app.faults.clear();
      const all = button(start, "Show all");
      await expect(all).toBeVisible();
      expect(
        (await measure(start.getByText("Recent conversations"))).y,
      ).toBeGreaterThan((await measure(button(start, "Issues"))).y);
      await expectUnmoved();
      await all.click();
      await expect(start.locator("[data-iori-external-session]")).toHaveCount(
        6,
      );
      await expect(button(start, "Reload")).toBeEnabled();
      await expectUnmoved();
      await button(start, "Show less").click();
      await expect(all).toBeVisible();
      await expectUnmoved();

      await page.mouse.click(...second.center);
      await expect(
        page.getByRole("tab", { name: app.cliId, selected: true }),
      ).toBeVisible();
      await app.terminalText(
        await terminalId(visibleTerminal(page)),
        "ACTOR_READY",
      );
      await expect(page.locator('[data-iori-tab-kind="terminal"]')).toHaveCount(
        1,
      );
    },
  );
}

test(
  "会話が0件でも読み込みの前後でCLIの位置を保つ",
  desktop,
  async ({ page, registeredApp: app, claudeConfigDir }) => {
    await prepareSessions(app, claudeConfigDir, 0);
    await app.open(page);
    await app.faults.hold("cli.sessions.list");
    await openFolder(page, app);
    const start = startTab(page);
    const loading = start.getByRole("status");
    await expect(loading).toHaveText("Loading");
    const expectUnmoved = await track(
      button(start, "Claude Code"),
      button(start, app.cliId),
    );
    await app.faults.clear();
    await expect(loading).toBeHidden();
    await expect(start.getByText("Recent conversations")).toBeHidden();
    await expectUnmoved();
  },
);

test(
  "会話の取得失敗と再試行でCLIが動かず、再読み込み失敗でも既存の会話が元の位置に残る",
  desktop,
  async ({ page, registeredApp: app, claudeConfigDir }) => {
    await prepareSessions(app, claudeConfigDir, 3);
    await app.open(page);
    await app.faults.fail("cli.sessions.list");
    await openFolder(page, app);
    const start = startTab(page);
    const alert = start.getByRole("alert");
    await expect(alert).toContainText("Could not load conversations. Retry.");
    const expectUnmoved = await track(
      button(start, "Claude Code"),
      button(start, app.cliId),
    );
    await app.faults.clear();
    await button(alert, "Retry").click();
    const sessions = start.locator("[data-iori-external-session]");
    await expect(sessions).toHaveCount(3);
    await expect(alert).toBeHidden();
    await expectUnmoved();
    const expectSessionsUnmoved = await track(
      ...[1, 2, 3].map((i) =>
        sessions.filter({ hasText: `Review change ${i}` }),
      ),
    );
    await app.faults.fail("cli.sessions.list");
    await button(start, "Reload").click();
    await expect(alert).toContainText("Could not load conversations. Retry.");
    await expectSessionsUnmoved();
    await expectUnmoved();
  },
);

test(
  "右分割のシェル終了後に会話が届いても空ペインのCLIと閉じるボタンが動かない",
  desktop,
  async ({ page, registeredApp: app, claudeConfigDir }) => {
    await prepareSessions(app, claudeConfigDir, 6);
    await app.open(page);
    await openFolder(page, app);
    await button(startTab(page), "Files").click();
    await button(page, "Split right").click();
    await button(startTab(page), "Bash").click();
    const terminal = visibleTerminal(page);
    await expect(terminal).toHaveAttribute("data-iori-stream-state", "ready");
    await app.faults.hold("cli.sessions.list");
    await sendLine(terminal, "exit");
    const empty = page.locator('[data-iori-view="empty-pane"]');
    await expect(empty.getByRole("status")).toHaveText("Loading");
    const expectUnmoved = await track(
      button(empty, "Claude Code"),
      button(empty, app.cliId),
      button(empty, "Close pane"),
      button(empty, "Files"),
    );
    await app.faults.clear();
    await expect(button(empty, "Show all")).toBeVisible();
    await expectUnmoved();
  },
);

test(
  "検索中に一致する会話が届いてもCLIとシェルの位置を保つ",
  desktop,
  async ({ page, registeredApp: app, claudeConfigDir }) => {
    await prepareSessions(app, claudeConfigDir, 6);
    await app.open(page);
    await app.faults.hold("cli.sessions.list");
    await openFolder(page, app);
    const start = startTab(page);
    await start.getByRole("textbox", { name: "Search" }).fill("a");
    await expect(start.getByRole("status")).toHaveText("Loading");
    const expectUnmoved = await track(
      button(start, "Claude Code"),
      button(start, "Bash"),
    );
    await app.faults.clear();
    await expect(start.locator("[data-iori-external-session]")).toHaveCount(6);
    await expectUnmoved();
  },
);

test(
  "チーム取得の失敗と再試行でCLIの位置を保つ",
  desktop,
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await app.faults.fail("teams.list");
    await openFolder(page, app);
    const start = startTab(page);
    const alert = start.getByRole("alert");
    await expect(alert).toContainText("Could not load teams. Retry.");
    const cli = await measure(button(start, app.cliId));
    await app.faults.clear();
    await button(alert, "Retry").click();
    await expect(
      start.getByText("No teams are available to select."),
    ).toBeVisible();
    await expect(alert).toBeHidden();
    await cli.expectUnmoved();
  },
);

test(
  "スマホの新しいタブで会話が末尾に届き、元の位置をタップすると指定したCLIが開く",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app, claudeConfigDir }) => {
    await prepareSessions(app, claudeConfigDir, 3);
    await app.open(page);
    await openFolder(page, app, true);
    await app.faults.hold("cli.sessions.list");
    await button(page, "New tab").tap();
    const picker = page.getByRole("dialog", { name: "New tab" });
    await expect(picker.getByRole("status")).toHaveText("Loading");
    const cli = await measure(button(picker, app.cliId));
    const bash = await measure(button(picker, "Bash"));
    const preview = await measure(button(picker, "Web Preview"));
    const cancel = await measure(button(picker, "Cancel"));
    await app.faults.clear();
    await expect(picker.locator("[data-iori-external-session]")).toHaveCount(3);
    await cli.expectUnmoved();
    await bash.expectUnmoved();
    await cancel.expectUnmoved();
    await preview.expectUnmoved();
    const heading = await measure(picker.getByText("Recent conversations"));
    expect(heading.y).toBeGreaterThan(bash.y);
    expect(heading.y).toBeGreaterThan(preview.y);
    await page.touchscreen.tap(...cli.center);
    await expect(picker).toBeHidden();
    await app.terminalText(
      await terminalId(visibleTerminal(page)),
      "ACTOR_READY",
    );
  },
);

async function openPendingFolderPicker(page: Page, app: App) {
  await app.open(page);
  await app.faults.hold("folders.suggestions");
  await button(page, "Add folder").click();
  const picker = page.getByRole("dialog", { name: "Add folder" });
  const recent = picker.getByRole("tab", { name: "Recent folders" });
  const browse = picker.getByRole("tab", { name: "Browse", exact: true });
  await expect(recent).toHaveAttribute("aria-selected", "true");
  await expect(picker.getByRole("status")).toHaveText("Loading");
  return { picker, recent, browse, tabsUnmoved: await track(recent, browse) };
}

test(
  "フォルダーの読み込みとタブ切替、複数件・1件・0件への絞り込みで外枠と一覧、キャンセルを動かさない",
  desktop,
  async ({ page, registeredApp: app, claudeConfigDir }) => {
    await prepareSessions(app, claudeConfigDir, 1);
    for (let i = 10; i < 26; i++) {
      const folder = `${app.folder}/release-${i}`;
      await mkdir(folder);
      await writeSession(claudeConfigDir, folder, `session-${i}`, "Review");
    }
    await app.faults.hold("folders.browse");
    const { picker, recent, browse, tabsUnmoved } =
      await openPendingFolderPicker(page, app);
    const search = picker.getByRole("searchbox", {
      name: "Search recent folders",
    });
    const searchPosition = await measure(search);
    const cancel = await measure(button(picker, "Cancel"));
    const list = picker.getByRole("tabpanel").locator("[aria-busy]");
    const frame = await centeredDialogFrame(picker);
    const { y } = await measure(list);
    const rowWidth = (await picker.getByRole("status").boundingBox())!.width;
    const checkLayout = async () => {
      await tabsUnmoved();
      await cancel.expectUnmoved();
      expect(await picker.boundingBox()).toEqual(frame);
      expect((await list.boundingBox())!.y).toBe(y);
      await expect(list).toHaveJSProperty("clientWidth", rowWidth);
    };
    const checkRows = async (rows: Locator, count: number) => {
      await expect(rows).toHaveCount(count);
      await checkLayout();
      expect((await rows.first().boundingBox())!.width).toBe(rowWidth);
    };
    await browse.click();
    const path = picker.getByRole("combobox", { name: "Folder path" });
    await expect(path).toBeVisible();
    await expect(picker.getByRole("status")).toHaveText("Loading");
    await checkLayout();
    await recent.click();
    await app.faults.clear();
    await expect(
      picker.getByRole("button", { name: `project ${app.folder}` }),
    ).toBeVisible();
    await expect(picker.getByRole("status")).toBeHidden();
    await searchPosition.expectUnmoved();
    const rows = picker.getByRole("button", { name: /release-\d+/ });
    await checkRows(rows, 16);
    await search.fill("release-10");
    await checkRows(rows, 1);
    await search.fill("missing");
    await expect(picker.getByText("No matching recent folders")).toBeVisible();
    await checkLayout();
    await browse.click();
    await path.fill(app.folder + "/release-");
    const options = picker.getByRole("option");
    await checkRows(options, 16);
    await path.fill(app.folder + "/release-10");
    await checkRows(options, 1);
    await path.fill(app.folder + "/release-10/");
    await expect(picker.getByText("No matching folders")).toBeVisible();
    await checkLayout();
    await recent.click();
    await search.clear();
    await checkRows(rows, 16);
    await searchPosition.expectUnmoved();
  },
);

test(
  "履歴が空でもタブとキャンセルが動かず、検索時だけ一致なしを表示する",
  desktop,
  async ({ page, registeredApp: app }) => {
    const { picker, recent, browse, tabsUnmoved } =
      await openPendingFolderPicker(page, app);
    const cancel = await measure(button(picker, "Cancel"));
    await app.faults.clear();
    const browseFolders = button(picker, "Browse folders");
    await expect(browseFolders).toBeVisible();
    await expect(recent).toHaveAttribute("aria-selected", "true");
    await tabsUnmoved();
    await cancel.expectUnmoved();
    const empty = picker.getByText("No matching recent folders");
    await expect(empty).toBeHidden();
    await picker.getByRole("searchbox").fill("missing");
    await expect(empty).toBeVisible();
    await browseFolders.click();
    await expect(browse).toHaveAttribute("aria-selected", "true");
    await tabsUnmoved();
    await recent.click();
    await expect(recent).toHaveAttribute("aria-selected", "true");
  },
);

test(
  "最近使ったフォルダーの取得に失敗しても同じタブで再試行できる",
  desktop,
  async ({ page, registeredApp: app, claudeConfigDir }) => {
    await prepareSessions(app, claudeConfigDir, 1);
    await app.open(page);
    await app.faults.fail("folders.suggestions");
    await button(page, "Add folder").click();
    const picker = page.getByRole("dialog", { name: "Add folder" });
    const recent = picker.getByRole("tabpanel", { name: "Recent folders" });
    await expect(recent.getByRole("alert")).toContainText(
      "Could not load folders. Retry.",
    );
    await expect(button(recent, "Browse folders")).toBeVisible();
    await app.faults.clear();
    await button(recent, "Retry").click();
    await expect(
      recent.getByRole("button", { name: app.folder }),
    ).toBeVisible();
    await expect(recent.getByRole("alert")).toBeHidden();
  },
);

test(
  "横向きでフォルダーの参照中も読み込み表示と追加・キャンセルが画面内に収まる",
  { tag: ["@phone", "@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 839, height: 412 });
    await app.open(page);
    await app.faults.hold("folders.browse");
    await button(page, "Add folder").click();
    const picker = page.getByRole("dialog", { name: "Add folder" });
    await picker.getByRole("tab", { name: "Browse", exact: true }).click();
    const loading = picker.getByRole("status");
    await expect(loading).toHaveText("Loading");
    await expect(loading).toBeInViewport();
    const add = picker.getByRole("button", { name: /^Add\b/ });
    const cancel = button(picker, "Cancel");
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await expect(add).toBeInViewport({ ratio: 1 });
    const unmoved = await track(cancel, add);
    await app.faults.clear();
    await expect(add).toBeEnabled();
    await expect(loading).toBeHidden();
    await unmoved();
  },
);

test(
  "Host切断中と再接続後も開始タブのコマンド・Terminal・ビュー・会話が残る",
  desktop,
  async ({ page, registeredApp: app, claudeConfigDir }) => {
    await prepareSessions(app, claudeConfigDir, 1);
    await app.request("workspace.commands.set", {
      path: app.folder,
      commands: [{ id: "build", name: "Build project", command: "echo build" }],
    });
    await app.open(page);
    await openFolder(page, app);
    const start = startTab(page);
    const unmoved = await track(
      button(start, "Build project"),
      button(start, "Bash"),
      button(start, "Files"),
      start.getByText("Review change 1", { exact: true }),
    );
    const disconnected = page.getByRole("img", {
      name: "Reconnecting…",
      exact: true,
    });
    await app.host.stop();
    await expect(disconnected).toBeVisible({ timeout: 10_000 });
    await unmoved();
    await expect(start.getByRole("status")).toHaveCount(0);
    await app.host.start();
    await expect(disconnected).toBeHidden();
    await unmoved();
  },
);

test(
  "TerminalとFiles・Boardを往復してもスニペットが残りポートと利用枠が動かない",
  desktop,
  async ({ page, registeredApp: app }) => {
    const uploadId = randomUUID();
    const script = `console.log(JSON.stringify({ windows: [{ remaining: 75, minutes: 300 }] }));`;
    await app.request("cli.definition.file.write", {
      uploadId,
      first: true,
      data: Buffer.from(script).toString("base64"),
    });
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "usage-test",
        name: "Usage test",
        command: { shell: "node --version" },
        usage: { script: "usage.mjs" },
      }),
      files: [{ name: "usage.mjs", uploadId }],
    });
    await createTeam(app, { name: "Tab team", roles: [] });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Tab team");
    const terminal = page.locator('[data-iori-tab-kind="terminal"]');
    const snippets = button(page, "Snippets");
    await expect(snippets).toBeEnabled();
    const expectUnmoved = await track(
      button(page, "Ports"),
      page.getByRole("button", { name: /Usage test usage/ }),
      snippets,
    );
    for (const name of ["Files", "Board"]) {
      await page.getByRole("tab", { name, exact: true }).click();
      await expect(snippets).toBeVisible();
      await expect(snippets).toBeDisabled();
      await expectUnmoved();
      await terminal.click();
      await expect(snippets).toBeEnabled();
      await expectUnmoved();
    }
  },
);

test(
  "別のHostのスニペットを選択中に先頭へ行が増えてもEnterで選んだ本文が入る",
  desktop,
  async ({ page, registeredApp: app }) => {
    const second = await app.addHost();
    await app.registerHost(second);
    await app.request("snippet.save", {
      definition: { name: "Local", body: "Local text" },
    });
    for (const name of ["First", "Second"]) {
      await second.request("snippet.save", {
        definition: { name, body: name + " remote text" },
      });
    }
    await app.faults.hold("snippet.list", { hostKey: app.hostKey });
    await app.open(page);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, app.cliId);
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, "ACTOR_READY");
    await button(page, "Snippets").click();
    const picker = page.getByRole("dialog", { name: "Snippets" });
    const search = picker.getByRole("searchbox");
    const local = button(picker, "Local");
    const target = button(picker, "Second · " + second.hostName);
    await expect(target).toBeVisible();
    await expect(local).toBeHidden();
    await search.press("ArrowDown");
    await expect(target).toHaveAttribute("aria-current", "true");
    await app.faults.clear();
    await expect(local).toBeInViewport();
    await expect(target).toHaveAttribute("aria-current", "true");
    await search.press("Enter");
    await expect(picker).toBeHidden();
    await sendLine(terminal, "");
    await app.terminalText(id, 'ACTOR_INPUT:"Second remote text"');
  },
);

test(
  "CIにブラウザで開くボタンが現れても再読み込みの位置を保つ",
  desktop,
  async ({ page, registeredApp: app }) => {
    const forge = await app.host.forge();
    await app.open(page);
    await openPath(page, forge.repository, app.hostKey);
    await app.faults.hold("forge.ci");
    await button(page, "CI failed").click();
    const reload = button(page, "Reload");
    const open = button(page, "Open in browser");
    await expect(reload).toBeDisabled();
    await expect(open).toBeHidden();
    const before = await measure(reload);
    await app.faults.clear();
    await expect(open).toBeVisible();
    await before.expectUnmoved();
  },
);

async function boxes(...elements: Locator[]) {
  return Promise.all(
    elements.map(async (element) => {
      await expect(element).toBeVisible();
      return (await element.boundingBox())!;
    }),
  );
}

function removalFrame(dialog: Locator) {
  return boxes(
    dialog,
    dialog.getByRole("heading", { name: /^Delete.*worktree/ }),
    dialog.getByRole("button", { name: "Cancel" }),
    dialog.getByRole("button", { name: /^(Delete|Retry)$/ }),
  );
}

async function openCleanup(page: Page, app: App) {
  const mobile = !!test.info().project.use.isMobile;
  await app.open(page);
  await openFolder(page, app, mobile);
  await sidebar(page, mobile);
  await app.faults.hold("worktrees.cleanup");
  const project = button(page, "project");
  if (mobile) await longPress(project);
  else await project.click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Delete merged worktrees…" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Delete merged worktrees?" });
  await expect(
    dialog.getByText("Fetching and checking worktrees…"),
  ).toBeVisible();
  return { dialog, initial: await removalFrame(dialog) };
}

const bothScreens = { tag: ["@desktop", "@phone", "@web-only"] };

test(
  "Mergedのworktreeの削除で読み込み中から0件まで外枠、見出しと操作が動かない",
  bothScreens,
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const { dialog, initial } = await openCleanup(page, app);
    await app.faults.clear();
    await expect(
      dialog.getByText("No merged worktrees to delete."),
    ).toBeVisible();
    expect(await removalFrame(dialog)).toEqual(initial);
  },
);

test(
  "Mergedのworktreeの削除で複数件が届いても外枠、見出しと操作が動かない",
  bothScreens,
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    for (const branch of ["feature-navigation", "feature-history"]) {
      const path = app.folder + "-" + branch;
      git(app.folder, "worktree", "add", "-b", branch, path);
      await writeFile(join(path, branch), "change\n");
      git(path, "add", branch);
      git(path, "commit", "-m", branch);
      git(app.folder, "merge", "--no-ff", branch, "-m", "Merge " + branch);
    }
    const { dialog, initial } = await openCleanup(page, app);
    await app.faults.clear();
    await expect(dialog.locator("[data-iori-removal-candidate]")).toHaveCount(
      2,
    );
    expect(await removalFrame(dialog)).toEqual(initial);
  },
);

test(
  "Mergedのworktreeの削除で取得失敗、再試行後も外枠、見出しと操作が動かない",
  bothScreens,
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const { dialog, initial } = await openCleanup(page, app);
    // Make Git unavailable only while the held request reads the test repository.
    const metadata = join(app.folder, ".git");
    await rename(metadata, metadata + ".saved");
    try {
      await app.faults.clear();
      await expect(dialog.getByRole("alert")).toContainText(
        "Could not load worktrees",
      );
      expect(await removalFrame(dialog)).toEqual(initial);
    } finally {
      await rename(metadata + ".saved", metadata);
    }
    await button(dialog, "Retry").click();
    await expect(
      dialog.getByText("No merged worktrees to delete."),
    ).toBeVisible();
    expect(await removalFrame(dialog)).toEqual(initial);
  },
);

async function singleWorktree(folder: string, warning: boolean) {
  await repository(folder);
  const path = folder + "-feature";
  git(folder, "worktree", "add", "-b", "feature", path);
  if (warning) await writeFile(join(path, "draft.txt"), "draft\n");
  return path;
}

for (const warning of [false, true]) {
  test(
    `worktree単体削除の読み込み後も外枠、見出しと操作が動かない（警告${warning ? "あり" : "なし"}）`,
    desktop,
    async ({ page, registeredApp: app }) => {
      const path = await singleWorktree(app.folder, warning);
      await app.open(page);
      await openFolder(page, app);
      await app.faults.hold("worktrees.preview");
      await page
        .locator(`[data-iori-worktree-path=${JSON.stringify(path)}]`)
        .click({ button: "right" });
      await page.getByRole("menuitem", { name: "Delete worktree" }).click();
      const dialog = page.getByRole("dialog", { name: "Delete worktree?" });
      await expect(dialog.getByText("Loading", { exact: true })).toBeVisible();
      await centeredDialogFrame(dialog);
      const initial = await removalFrame(dialog);
      await app.faults.clear();
      await expect(
        dialog.getByRole("button", { name: "Delete", exact: true }),
      ).toBeEnabled();
      await expect(
        dialog.getByText(/Uncommitted changes will be lost/),
      ).toHaveCount(Number(warning));
      expect(await removalFrame(dialog)).toEqual(initial);
    },
  );
}

test(
  "worktree作成で候補の読み込みと長い指示の入力後も中央の枠と右列、下端の操作を保つ",
  desktop,
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.open(page);
    await openFolder(page, app);
    await app.faults.hold("worktrees.options");
    await button(page, "New worktree").click();
    const dialog = page.getByRole("dialog", { name: "New worktree" });
    const create = button(dialog, "Create worktree");
    await expect(create).toBeDisabled();
    const frame = await centeredDialogFrame(dialog);
    await app.faults.clear();
    await expect(create).toBeEnabled();
    expect(await dialog.boundingBox()).toEqual(frame);

    const instruction = dialog.getByRole("textbox", {
      name: "First instruction (optional)",
    });
    const fields = [
      dialog.getByRole("heading", { name: "New worktree", exact: true }),
      dialog.getByRole("textbox", { name: "Name (optional)" }),
      dialog.getByRole("combobox", { name: "Base branch" }),
      dialog.getByRole("textbox", {
        name: "Command to run after creating a worktree",
      }),
    ];
    const actions = [
      button(dialog, "Cancel"),
      button(dialog, "Here (without a worktree)"),
      create,
    ];
    const initial = await boxes(...fields, ...actions);
    const draft = Array.from(
      { length: 30 },
      (_, i) => `Check change ${i + 1}`,
    ).join("\n");
    await instruction.fill(draft);
    await expect(instruction).toHaveValue(draft);
    const { x, width } = (await instruction.boundingBox())!;
    for (const field of fields) {
      await expect(field).toBeInViewport({ ratio: 1 });
      expect((await field.boundingBox())!.x).toBeGreaterThanOrEqual(x + width);
    }
    for (const action of actions)
      await expect(action).toBeInViewport({ ratio: 1 });
    expect(await dialog.boundingBox()).toEqual(frame);
    expect(await boxes(...fields, ...actions)).toEqual(initial);
  },
);

test.describe("Client更新後の起動", () => {
  test.use({ clientUpdates: true });

  test(
    "Hostが1件でも停止の確認で見出しと右端の閉じるボタンが動かない",
    desktop,
    async ({ page, registeredApp: app }) => {
      const host = await app.addHost({ updates: true });
      await app.registerHost(host);
      await app.open(page);
      await openPath(page, host.folder, host.hostKey);
      await launch(page, host.cliId);
      const terminal = visibleTerminal(page);
      const id = await terminalId(terminal);
      await app.terminalText(id, "ACTOR_READY");
      await sendLine(
        terminal,
        JSON.stringify({ id: "active", hook: "UserPromptSubmit" }),
      );
      await app.terminalText(id, "ACTOR_HOOK:active");
      await app.faults.hold("host.update.prepare");
      // Supply the pending update saved by the previous Client at the native boundary.
      await page.routeWebSocket(
        new URL(app.url).searchParams.get("iori-bridge")!,
        (route) => {
          const server = route.connectToServer();
          route.onMessage((data) => {
            const { command, id, args } = JSON.parse(String(data));
            if (
              command === "native_load_view" &&
              args.scope === "client-update-hosts"
            )
              route.send(
                JSON.stringify({
                  id,
                  result: {
                    version: host.updateVersion,
                    hostKeys: [host.hostKey],
                  },
                }),
              );
            else server.send(data);
          });
        },
      );
      await page.reload();
      const dialog = page.getByRole("dialog", { name: "Update iori Host" });
      const close = dialog.getByRole("button", { name: "Close", exact: true });
      const footer = dialog.locator('[data-slot="dialog-footer"]');
      const frame = () =>
        boxes(
          dialog,
          dialog.getByRole("heading", { name: "Update iori Host" }),
          close,
          footer,
        );
      await expect(dialog.getByText("Checking", { exact: true })).toBeVisible();
      const initial = await frame();
      await app.faults.clear();
      await expect(
        dialog.getByRole("button", { name: "Stop and update", exact: true }),
      ).toBeVisible();
      const final = await frame();
      expect(final).toEqual(initial);
      const button = final[2]!,
        row = final[3]!;
      expect(button.x + button.width).toBe(row.x + row.width);
    },
  );
});

test(
  "Quick Openの検索結果が多数、1件、0件に変わっても高さと案内が動かない",
  desktop,
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    for (const branch of ["navigation", "history", "reviews"])
      git(
        app.folder,
        "worktree",
        "add",
        "-b",
        branch,
        app.folder + "-" + branch,
      );
    await app.open(page);
    await openFolder(page, app);
    await page.keyboard.press("Control+Shift+K");
    const dialog = page.getByRole("dialog", { name: "Quick Open" });
    const input = dialog.getByRole("combobox");
    const frame = () =>
      boxes(dialog, input, dialog.getByText("Esc", { exact: true }));
    await input.fill("project");
    const options = dialog.getByRole("option");
    await expect(options.nth(3)).toBeVisible();
    const initial = await frame();
    await input.fill("project navigation");
    await expect(options).toHaveCount(1);
    expect(await frame()).toEqual(initial);
    await input.fill("no-such-project");
    await expect(dialog.getByText("No matches")).toBeVisible();
    expect(await frame()).toEqual(initial);
  },
);

test(
  "FilesのQuick Openは読み込み中、多数、1件、0件で外枠と検索欄が動かない",
  desktop,
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files(
      Object.fromEntries(
        Array.from({ length: 25 }, (_, i) => [`file-${i}.txt`, "text"]),
      ),
    );
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("tab", { name: "Files", exact: true }).click();
    await app.faults.hold("files.find");
    await page.keyboard.press("Control+p");
    const dialog = page.getByRole("dialog", { name: "Go to file" });
    const input = dialog.getByRole("combobox");
    const frame = () => boxes(dialog, input);
    await expect(dialog.getByRole("status")).toBeVisible();
    const initial = await frame();
    await app.faults.clear();
    await expect(dialog.getByRole("option").nth(20)).toBeVisible();
    expect(await frame()).toEqual(initial);
    await input.fill("file-24");
    await expect(dialog.getByRole("option")).toHaveCount(1);
    expect(await frame()).toEqual(initial);
    await input.fill("no-such-file");
    await expect(dialog.getByText("No matches")).toBeVisible();
    expect(await frame()).toEqual(initial);
  },
);

test(
  "Recordsのグラフは最初に表示した点の位置が変わらない",
  desktop,
  async ({ page, registeredApp: app }) => {
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        const point = document.querySelector<HTMLElement>(
          "[data-iori-record-point]",
        );
        if (!point) return;
        observer.disconnect();
        const { x, y } = point.getBoundingClientRect();
        point.dataset.initialPosition = JSON.stringify({ x, y });
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    await createTeam(app, { name: "Records team" });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Records team");
    const parent = await terminalId(visibleTerminal(page));
    await app.terminalText(parent, "ACTOR_PROMPT:");
    const command = async (terminal: string, id: string, command: string[]) => {
      await app.input(terminal, JSON.stringify({ id, command }) + "\r");
      await app.terminalText(
        terminal,
        new RegExp(`ACTOR_RESULT:${id}:.*"ok":true`),
      );
    };
    await command(parent, "delegate", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Review navigation",
      "--worktree",
      "parent",
      "--body",
      "Check navigation.",
    ]);
    const row = page
      .locator("[data-iori-child-id]")
      .filter({ hasText: "Review navigation" });
    const childId = (await row.getAttribute("data-iori-child-id"))!;
    await row.getByRole("button").first().click();
    const child = await terminalId(visibleTerminal(page));
    await app.terminalText(child, "ACTOR_PROMPT:");
    await command(child, "report", ["report", "--body", "Checked navigation."]);
    await page.locator(`[data-iori-terminal-row="${parent}"]`).click();
    await command(parent, "accept", [
      "finish",
      childId,
      "--decision",
      "accept",
      "--reason",
      "Verified",
      "--worktree",
      "keep",
    ]);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Records", exact: true }).click();
    const point = page.locator("[data-iori-record-point]").first();
    await expect(point).toHaveAttribute("data-initial-position", /.+/);
    const { x, y } = (await point.boundingBox())!;
    expect(
      JSON.parse((await point.getAttribute("data-initial-position"))!),
    ).toEqual({ x, y });
  },
);
