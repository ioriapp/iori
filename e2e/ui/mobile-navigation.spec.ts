import { basename } from "node:path";
import { createTeam, launch } from "./fixtures/journeys.ts";
import {
  test,
  expect,
  openFolder,
  visibleTerminal,
  terminalId,
} from "./fixtures/test.ts";

test(
  "スマホの一覧から会話へ移り入力して戻りドロワーからホームへ移動する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: "Mobile team", roles: [] });
    await app.open(page);
    await openFolder(page, app, true);
    await page.getByRole("button", { name: "New tab", exact: true }).tap();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Mobile team", exact: true })
      .tap();
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "ACTOR_PROMPT:");
    await page.getByRole("button", { name: "Open sidebar", exact: true }).tap();
    await page.getByRole("button", { name: "Home", exact: true }).tap();
    await page.locator("[data-iori-board-worktree]").tap();
    await page
      .getByRole("button", { name: "Open conversation", exact: true })
      .tap();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      id,
    );
    await page
      .getByRole("textbox", { name: "Type a message…", exact: true })
      .fill(
        JSON.stringify({ id: "mobile-navigation", hook: "UserPromptSubmit" }),
      );
    await page.getByRole("button", { name: "Send", exact: true }).tap();
    await app.terminalText(id, "ACTOR_HOOK:mobile-navigation");
    await app.back(page);
    await expect(page.locator('[data-iori-view="board"]')).toBeVisible();
    await app.back(page);
    await expect(page.locator('[data-iori-view="mobile-home"]')).toBeVisible();
    await page.locator("[data-iori-board-worktree]").tap();
    await page.getByRole("button", { name: "Open sidebar", exact: true }).tap();
    await page.getByRole("button", { name: "Home", exact: true }).tap();
    await expect(page.locator('[data-iori-view="mobile-home"]')).toBeVisible();
  },
);

test(
  "モバイルドロワーのworktree行を1タップすると直ちにそのworktreeへ遷移してドロワーが閉じる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, true);
    await page.getByRole("button", { name: "Open sidebar", exact: true }).tap();
    await page.getByRole("button", { name: "Home", exact: true }).tap();
    await expect(page.locator('[data-iori-view="mobile-home"]')).toBeVisible();
    await page.getByRole("button", { name: "Open sidebar", exact: true }).tap();
    const worktreeButton = page.locator(
      `[data-iori-worktree-path=${JSON.stringify(app.folder)}]`,
    );
    await expect(worktreeButton).toBeVisible();
    await worktreeButton.tap();
    const header = page.locator('[data-iori-part="mobile-location"]');
    await expect(
      header.getByRole("navigation", { name: "Workspace" }),
    ).toBeVisible();
    await header
      .getByRole("button", { name: basename(app.folder), exact: true })
      .tap();
    const location = page.getByRole("dialog");
    await expect(location.getByText(app.folder, { exact: true })).toBeVisible();
    await app.back(page);
    await expect(location).toBeHidden();
    await expect(
      page.locator('[data-slot="sidebar"][data-mobile="true"]'),
    ).toBeHidden();
  },
);

test(
  "スマホの上部View切替バーとセッション切替で複数セッションを行き来できる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, true);

    await page.getByRole("button", { name: "New tab", exact: true }).tap();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Bash", exact: true })
      .tap();
    const firstId = await terminalId(visibleTerminal(page));
    const tabs = page.getByRole("navigation", { name: "Workspace" });
    const switcher = tabs.getByRole("button", { name: "Switch terminals" });
    await expect(switcher).toHaveCount(0);

    const files = tabs.getByRole("button", { name: "Files", exact: true });
    await files.tap();
    await expect(files).toHaveAttribute("aria-current", "page");
    await expect(page.locator('[data-iori-view="files"]')).toBeVisible();

    const terminal = tabs.getByRole("button", {
      name: "Terminal",
      exact: true,
    });
    await terminal.tap();
    await expect(terminal).toHaveAttribute("aria-current", "page");
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      firstId,
    );

    await expect(visibleTerminal(page).getByRole("textbox")).not.toBeFocused();

    await page.getByRole("button", { name: "New tab", exact: true }).tap();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Bash", exact: true })
      .tap();
    const secondId = await terminalId(visibleTerminal(page));
    expect(secondId).not.toBe(firstId);

    await expect(switcher).toBeVisible();
    await switcher.tap();
    await page.locator(`[data-iori-mobile-session="${firstId}"]`).tap();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      firstId,
    );
  },
);

test(
  "ホームの同じworktreeで実行中の各会話を直接開ける",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, true);
    const start = async (name: string) => {
      await launch(page, app.cliId);
      const id = await terminalId(visibleTerminal(page));
      await app.terminalText(id, "ACTOR_READY");
      await app.input(
        id,
        JSON.stringify({ id: name, hook: "UserPromptSubmit" }) + "\r",
      );
      await app.terminalText(id, "ACTOR_HOOK:" + name);
      return id;
    };
    const first = await start("first");
    const second = await start("second");
    expect(second).not.toBe(first);
    for (const id of [first, second]) {
      await page.getByRole("button", { name: "Open sidebar" }).tap();
      await page.getByRole("button", { name: "Home", exact: true }).tap();
      const group = page.locator("[data-iori-running-worktree]");
      await expect(group.getByRole("button")).toHaveCount(2);
      await group.locator(`[data-iori-running-terminal="${id}"]`).tap();
      await expect(visibleTerminal(page)).toHaveAttribute(
        "data-iori-terminal-id",
        id,
      );
    }
  },
);

test(
  "スマホのサイドバーからHostを追加すると招待を入力できる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Open sidebar" }).tap();
    await page
      .getByRole("button", { name: "Add iori Host", exact: true })
      .tap();
    await expect(
      page.locator('[data-slot="sidebar"][data-mobile="true"]'),
    ).toBeHidden();
    await expect(
      page
        .getByRole("dialog")
        .getByRole("textbox", { name: "Invitation", exact: true }),
    ).toBeEditable();
  },
);

test(
  "スマホでTerminal検索にフォーカスし、一致件数を表示して検索中だけキーの帯を閉じる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, true);
    await launch(page, app.cliId);
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, "ACTOR_READY");
    const controls = terminal.locator(
      '[data-iori-panel="terminal-mobile-controls"]',
    );
    await expect(controls).toBeVisible();
    await terminal
      .locator('[data-iori-part="terminal-screen"]')
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Search", exact: true }).tap();
    const search = terminal.getByRole("textbox", {
      name: "Search terminal output",
    });
    await expect(search).toBeFocused();
    await expect(controls).toBeHidden();
    await search.fill("ACTOR_READY");
    await search.press("Enter");
    await expect(terminal.getByRole("status")).toHaveText("1/1");
    await search.fill("missing-actor");
    await search.press("Enter");
    await expect(terminal.getByRole("status")).toHaveText("No matches");
    await terminal.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(search).toBeHidden();
    await expect(controls).toBeVisible();
  },
);
