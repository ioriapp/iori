import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import {
  type App,
  expect,
  openFolder,
  sendLine,
  terminalId,
  visibleTerminal,
} from "./fixtures/test.ts";
import { createTeam, launch, openPath } from "./fixtures/journeys.ts";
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
        start.getByRole("textbox", { name: "Search" }),
      );
      const expectUnmoved = async () => {
        await second.expectUnmoved();
        await otherControlsUnmoved();
      };
      await app.faults.clear();
      const all = button(start, "Show all");
      await expect(all).toBeVisible();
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
    const cancel = await measure(button(picker, "Cancel"));
    await app.faults.clear();
    await expect(picker.locator("[data-iori-external-session]")).toHaveCount(3);
    await cli.expectUnmoved();
    await bash.expectUnmoved();
    await cancel.expectUnmoved();
    const heading = await measure(picker.getByText("Recent conversations"));
    const preview = await measure(button(picker, "Web Preview"));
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
    const { height } = (await picker.boundingBox())!;
    const { y } = await measure(list);
    const rowWidth = (await picker.getByRole("status").boundingBox())!.width;
    const checkLayout = async () => {
      await tabsUnmoved();
      await cancel.expectUnmoved();
      expect((await picker.boundingBox())!.height).toBe(height);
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
