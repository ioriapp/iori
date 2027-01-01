import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { basename, join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { createTeam, launch, sidebar } from "./fixtures/journeys.ts";
import { git, repository } from "./support/reading.ts";
import { longPress } from "./fixtures/browser.ts";
import {
  type App,
  type ClientPlatform,
  test,
  expect,
  openFolder,
  visibleTerminal,
  terminalId,
} from "./fixtures/test.ts";

test(
  "スマホで一覧からBoard、会話へ進み、戻る操作でBoardを経て一覧へ戻る",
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
    await page.getByRole("button", { name: "Back to list", exact: true }).tap();
    const parent = page.locator(`[data-iori-terminal-row="${id}"]`);
    await expect(parent.locator(".nav-session-title")).toHaveText(
      "Mobile team",
    );
    await expect(parent.locator(".nav-session-detail")).toContainText(
      app.cliId,
    );
    await page.getByRole("button", { name: /^Board · / }).tap();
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
    await expect(page.locator('[data-iori-view="mobile-list"]')).toBeVisible();
    await page.getByRole("button", { name: /^Board · / }).tap();
    await backToList(page);
  },
);

test(
  "スマホの最初の画面に一覧を表示し、worktreeの1タップで詳細へ移る",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    const list = page.locator('[data-iori-view="mobile-list"]');
    await expect(
      list.getByRole("button", { name: "AI Agents/Teams", exact: true }),
    ).toBeVisible();
    await expect(
      list.getByRole("button", { name: "Add folder…", exact: true }),
    ).toBeVisible();
    await expect(
      page.locator('[data-iori-action="sidebar-toggle"]'),
    ).toHaveCount(0);
    await expect(
      list.getByRole("button", { name: "Active only 0" }),
    ).toHaveAttribute("aria-pressed", "false");
    await list.getByRole("button", { name: "Settings", exact: true }).tap();
    await backToList(page);
    await list
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .tap();
    await backToList(page);
    await openFolder(page, app, true);
    await backToList(page);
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
    await expect(list).toBeHidden();
  },
);

test(
  "スマホで初めて開くworktreeに既存の会話があれば直近の会話を表示する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.request("folders.open", { path: app.folder });
    const cli = { cliId: app.cliId, cwd: app.folder };
    await app.request("cli.launch", cli);
    const { terminal } = await app.request("cli.launch", cli);
    await app.open(page);
    const list = page.locator('[data-iori-view="mobile-list"]');
    await expect(list.locator("[data-iori-terminal-row]")).toHaveCount(2);
    await list.getByRole("button", { name: "main", exact: true }).tap();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      terminal.id,
    );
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
    await expect(page.getByRole("dialog", { name: "New tab" })).toBeHidden();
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
  "一覧の同じworktreeで実行中の各会話を直接開ける",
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
      await backToList(page);
      const list = page.locator('[data-iori-view="mobile-list"]');
      await expect(list.locator("[data-iori-terminal-row]")).toHaveCount(2);
      await list.locator(`[data-iori-terminal-row="${id}"]`).tap();
      await expect(visibleTerminal(page)).toHaveAttribute(
        "data-iori-terminal-id",
        id,
      );
    }
  },
);

test(
  "スマホの一覧からHostを追加すると招待を入力できる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page
      .getByRole("button", { name: "Add iori Host", exact: true })
      .tap();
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

async function backToList(page: Page) {
  await page.getByRole("button", { name: "Back to list", exact: true }).tap();
  await expect(page.locator('[data-iori-view="mobile-list"]')).toBeVisible();
}

async function leaveTerminalOnDesktop(page: Page, isMobile: boolean) {
  if (isMobile) return;
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page.locator('[data-iori-action="workspace-open-files"]').click();
}

async function startTeam(
  page: Page,
  app: App,
  mobile = true,
  childCli = app.cliId,
) {
  const name = "Release team";
  await createTeam(app, {
    name,
    roles: [{ name: "Worker", candidate: { cli: childCli } }],
  });
  await app.open(page);
  await openFolder(page, app, mobile);
  return async (
    goal: string,
    task: string,
    options: { done?: boolean; child?: string } = {},
  ) => {
    await launch(page, name);
    const parent = await terminalId(visibleTerminal(page));
    await app.terminalText(parent, "ACTOR_PROMPT:");
    const commands = [
      ["plan", "goal", "--body", goal],
      ["plan", "add", "--title", task],
    ];
    if (options.done) commands.push(["plan", "update", "1", "--state", "done"]);
    if (options.child) {
      commands.push([
        "delegate",
        "--role",
        "Worker",
        "--difficulty",
        "medium",
        "--title",
        options.child,
        "--worktree",
        "parent",
        "--body",
        "Check the package.",
      ]);
    }
    await app.input(
      parent,
      commands
        .map((command, id) => JSON.stringify({ id, command }) + "\r")
        .join(""),
    );
    for (const id of commands.keys()) {
      await app.terminalText(
        parent,
        new RegExp(`ACTOR_RESULT:${id}:.*"ok":true`),
      );
    }
    return parent;
  };
}

test(
  "スマホで子の情報が遅れて届いても押している次の承認を誤送信しない",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const script = fileURLToPath(
      new URL("../host/fixtures/approval-cli.mjs", import.meta.url),
    );
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "claude",
        name: "claude",
        command: { shell: `'${process.execPath}' '${script}' claude` },
      }),
    });
    const actor = fileURLToPath(
      new URL("../../verification/host/lifecycle-cli.mjs", import.meta.url),
    );
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "approval-actor",
        name: "approval-actor",
        command: {
          shell: `'${process.execPath}' '${actor}' --action approval`,
        },
        hooks: {
          format: "claude-settings",
          file: join(app.folder, "approval-settings.json"),
          sessionId: "session_id",
          rules: [
            { event: "SessionStart", state: "idle" },
            { event: "UserPromptSubmit", state: "active" },
            {
              event: "PermissionRequest",
              state: "waiting",
              attention: "approval",
              tool: "tool_name",
            },
            { event: "Stop", state: "done" },
          ],
        },
      }),
    });
    const launchGoal = await startTeam(page, app, true, "approval-actor");
    await launchGoal("Review", "Check package", { child: "Check signatures" });
    await launch(page, "claude");
    const other = await terminalId(visibleTerminal(page));
    await app.terminalText(other, "APPROVAL_READY");
    await backToList(page);
    const cards = page
      .getByRole("region", { name: "Attention" })
      .getByRole("article");
    await expect(cards.first()).toContainText("Worker");
    await app.input(
      other,
      JSON.stringify({ id: "second", command: "echo second" }) + "\r",
    );
    await expect(cards).toHaveCount(2);
    await app.faults.hold("teams.children");
    await page.reload();
    const first = cards.first();
    await expect(first).toContainText("Review");
    await expect(first).not.toContainText("Worker");
    const second = cards.filter({ hasText: "echo second" });
    const allow = second.getByRole("button", { name: "Allow", exact: true });
    const deny = second.getByRole("button", { name: "Deny", exact: true });
    await expect(allow).toBeEnabled();
    const box = (await allow.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await app.faults.clear();
    await expect(first).toContainText("Worker");
    await expect(allow).toBeDisabled();
    await expect(deny).toBeDisabled();
    await expect(allow).toBeEnabled();
    const moved = (await allow.boundingBox())!;
    await page.mouse.move(
      moved.x + moved.width / 2,
      moved.y + moved.height / 2,
    );
    await page.mouse.up();
    await deny.tap();
    await expect(second.getByRole("status")).toHaveText("Denied");
  },
);

async function checkChildStatusWidth(
  page: Page,
  child: Locator,
  isMobile: boolean,
) {
  if (isMobile) return;
  const status = child.locator(".nav-child-state");
  await expect(status).toHaveText("Running");
  const fullWidth = (await status.boundingBox())!.width;
  const handle = page.getByRole("separator", { name: "Resize sidebar" });
  const box = (await handle.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(270, y);
  await page.mouse.up();
  await expect(handle).toHaveAttribute("aria-valuenow", "270");
  expect((await status.boundingBox())!.width).toBe(fullWidth);
}

async function elapsedRight(row: Locator) {
  const time = row.locator("time");
  await expect(time).toBeVisible();
  const { x, width } = (await time.boundingBox())!;
  return x + width;
}

async function openTeamBoard(page: Page, board: Locator, isMobile: boolean) {
  if (isMobile) await board.tap();
  else await board.click();
  const detail = page.locator('[data-iori-view="board"]');
  await expect(
    detail
      .locator("[data-iori-plan-task]")
      .getByText("Check APK", { exact: true }),
  ).toBeVisible();
  const conversation = detail.getByRole("button", {
    name: "Open conversation",
    exact: true,
  });
  await expect(conversation).toBeVisible();
  expect((await conversation.boundingBox())!.height).toBeLessThanOrEqual(32);
  const current = isMobile
    ? page
        .getByRole("navigation", { name: "Workspace" })
        .getByRole("button", { name: "Board", exact: true })
    : board;
  await expect(current).toHaveAttribute("aria-current", "page");
  if (isMobile) {
    await backToList(page);
    await expect(board).toBeVisible();
    await expect(board).not.toHaveAttribute("aria-current", "page");
  }
}

test(
  "親の直下のBoard行から進捗を開け、親・子・単独のCLIで経過時間が揃い、完了しても題名が動かない",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app, isMobile }) => {
    const launchGoal = await startTeam(page, app, isMobile);
    const parent = await launchGoal("Release Android", "Check APK", {
      child: "Check signatures",
    });
    const { terminal: shell } = await app.request("terminal.create", {
      cwd: app.folder,
      shell: "bash",
    });
    await launch(page, app.cliId);
    const cliId = await terminalId(visibleTerminal(page));
    await app.terminalText(cliId, "ACTOR_READY");
    await app.input(
      cliId,
      JSON.stringify({ id: "start", hook: "UserPromptSubmit" }) + "\r",
    );
    await sidebar(page, isMobile);

    const list = page.locator(".nav-sidebar");
    const session = (id: string) =>
      list.locator(`[data-iori-terminal-row="${id}"]`);
    const parentRow = session(parent);
    const child = list
      .getByRole("button")
      .filter({ has: page.getByTitle("Check signatures", { exact: true }) });
    const board = list.getByRole("button", {
      name: "Board · Release Android",
      exact: true,
    });
    await expect(board).toBeVisible();
    await expect(board).toHaveCSS("border-top-width", "0px");
    await expect(child).toHaveCount(0);
    await list
      .getByRole("button", { name: "Expand Board", exact: true })
      .click();
    await expect(child).toBeVisible();
    await expect(
      board.locator("..").getByRole("button", { name: /^Board/ }),
    ).toHaveCount(1);
    const shellRow = session(shell.id).locator("..");
    await expect(shellRow).toBeVisible();
    const parentBox = (await parentRow.locator("..").boundingBox())!;
    const row = (await board.boundingBox())!;
    expect(row.y).toBe(parentBox.y + parentBox.height);
    expect(row.height).toBe((await shellRow.boundingBox())!.height);

    const standalone = session(cliId);
    await expect(
      standalone.getByRole("img", { name: "Running" }),
    ).toBeVisible();
    await checkChildStatusWidth(page, child, isMobile);
    const edges = await Promise.all(
      [parentRow, child, standalone].map(elapsedRight),
    );
    expect(Math.max(...edges) - Math.min(...edges)).toBeLessThanOrEqual(1);
    const title = standalone.locator(".nav-session-title");
    await expect(title).toBeVisible();
    const start = (await title.boundingBox())!.x;
    for (const other of [parentRow, shellRow]) {
      const name = other.locator(".nav-session-title");
      await expect(name).toBeVisible();
      expect((await name.boundingBox())!.x).toBe(start);
    }
    await leaveTerminalOnDesktop(page, isMobile);
    await app.input(cliId, JSON.stringify({ id: "done", hook: "Stop" }) + "\r");
    await expect(standalone.getByRole("img", { name: "Unread" })).toBeVisible();
    expect((await title.boundingBox())!.x).toBe(start);

    await openTeamBoard(page, board, isMobile);
  },
);

// Only the browser fixture can resize a phone during the journey.
async function preparePhoneWidths(page: Page, platform: ClientPlatform) {
  if (platform !== "web") return [];
  // Start with a short viewport so reaching the last conversation requires scrolling.
  await page.setViewportSize({ width: 320, height: 640 });
  return [390, 360, 320];
}

test(
  "作業中のチームを一時展開し、親・子・Boardを直接開いても検索、絞り込み、スクロール位置を保つ",
  { tag: "@phone" },
  async ({ page, registeredApp: app, clientPlatform }) => {
    const launchGoal = await startTeam(page, app);
    const prefix =
      "Prepare the next release for publication by checking the changes in the installation guide and the signed packages for ";
    const history = [1, 2, 3, 4, 4].map(
      (version) => prefix + `version ${version}`,
    );
    for (const goal of history)
      await launchGoal(goal, "Publish package", { done: true });
    const goal = prefix + "Android";
    const task = "Verify installation";
    const child =
      "Check whether the published package can be installed on a device running the previous release of Android";
    const parent = await launchGoal(goal, task, { child });
    const widths = await preparePhoneWidths(page, clientPlatform);
    await backToList(page);
    const list = page.locator('[data-iori-view="mobile-list"]');
    const title = list.getByTitle(goal, { exact: true });
    const boardRow = list.getByRole("button", { name: `Board · ${goal}` });
    const subtask = list.getByTitle(child, { exact: true });
    const sessions = list.locator("[data-iori-terminal-row]");
    const filter = list.getByRole("button", {
      name: "Active only 1",
      exact: true,
    });
    const search = list.getByRole("textbox", { name: "Search", exact: true });
    const collapse = list.getByRole("button", {
      name: `Collapse ${basename(app.folder)}`,
      exact: true,
    });
    await expect(sessions).toHaveCount(history.length + 1);
    await expect(list.getByText(/^Started /)).toHaveCount(2);
    await expect(list.getByTitle(history[0], { exact: true })).toHaveText(
      /^Prepare.*….*version 1$/,
    );
    await title.scrollIntoViewIfNeeded();
    await title.tap();
    await backToList(page);
    await expect(title).toBeInViewport();
    await collapse.tap();
    await expect(title).toBeHidden();
    await filter.tap();
    await expect(sessions).toHaveCount(1);
    await expect(boardRow).toContainText("Running 1");
    await search.fill("Android");
    for (const width of widths) {
      await page.setViewportSize({
        width,
        height: page.viewportSize()!.height,
      });
      await expect(title).toHaveText(/^Prepare.*….*Android$/);
      await expect(subtask).toHaveText(/^Check.*….*Android$/);
      await expect(
        list.getByRole("button", { name: "Quick Open", exact: true }),
      ).toBeInViewport({ ratio: 1 });
      await expect(boardRow).toBeInViewport({ ratio: 1 });
      await expect(subtask).toBeInViewport({ ratio: 1 });
    }
    await title.tap();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      parent,
    );
    await backToList(page);
    await expect(search).toHaveValue("Android");
    await expect(filter).toHaveAttribute("aria-pressed", "true");
    await subtask.tap();
    const { terminals } = await app.request("terminal.list", {});
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      terminals.find((item) => item.teamChild)!.id,
    );
    await app.back(page);
    await boardRow.tap();
    await expect(
      page
        .locator('[data-iori-view="board"] [data-iori-plan-task]')
        .getByText(task, { exact: true }),
    ).toBeVisible();
    await backToList(page);
    await search.clear();
    const clearFilter = list.getByRole("button", {
      name: "Clear filter",
      exact: true,
    });
    await expect(clearFilter).toBeVisible();
    expect((await clearFilter.boundingBox())!.height).toBeLessThanOrEqual(32);
    await clearFilter.tap();
    await expect(filter).toHaveAttribute("aria-pressed", "false");
    await expect(title).toBeHidden();
    await list
      .getByRole("button", {
        name: `Expand ${basename(app.folder)}`,
        exact: true,
      })
      .tap();
    await expect(sessions).toHaveCount(history.length + 1);
  },
);

test(
  "同じworktreeの目標別にBoardを開き、親・子・別の目標の会話を切り替えてもPlanが一致する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const launchGoal = await startTeam(page, app);
    const android = await launchGoal("Release Android", "Check APK");
    const windows = await launchGoal("Release Windows", "Check installer", {
      child: "Check signatures",
    });
    await backToList(page);
    const plan = page.locator('[data-iori-view="board"]');
    const tabs = page.getByRole("navigation", { name: "Workspace" });
    const select = async (name: RegExp, id: string) => {
      await tabs.getByRole("button", { name: "Switch terminals" }).tap();
      await page.getByRole("menuitem", { name }).tap();
      await expect(visibleTerminal(page)).toHaveAttribute(
        "data-iori-terminal-id",
        id,
      );
    };
    await page.getByRole("button", { name: "Board · Release Android" }).tap();
    await expect(
      plan
        .locator("[data-iori-plan-task]")
        .getByText("Check APK", { exact: true }),
    ).toBeVisible();
    await backToList(page);
    await page.getByRole("button", { name: "Board · Release Windows" }).tap();
    await expect(
      plan
        .locator("[data-iori-plan-task]")
        .getByText("Check installer", { exact: true }),
    ).toBeVisible();
    await select(/Release Windows/, windows);
    const { terminals } = await app.request("terminal.list", {});
    const child = terminals.find((item) => item.teamChild)!.id;
    await select(/Check signatures/, child);
    await tabs.getByRole("button", { name: "Board" }).tap();
    await expect(
      plan
        .locator("[data-iori-plan-task]")
        .getByText("Check installer", { exact: true }),
    ).toBeVisible();
    await tabs.getByRole("button", { name: "Conversation", exact: true }).tap();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      child,
    );
    await app.terminalText(child, "ACTOR_PROMPT:");
    await app.input(
      child,
      JSON.stringify({
        id: "ask",
        command: ["ask", "--body", "Which package?"],
      }) + "\r",
    );
    await app.terminalText(child, /ACTOR_RESULT:ask:.*"ok":true/);
    await tabs.getByRole("button", { name: "Switch terminals" }).tap();
    await expect(
      page.getByRole("menuitem", { name: /Check signatures/ }),
    ).toContainText("Question");
    await page.getByRole("menuitem", { name: /Release Android/ }).tap();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      android,
    );
    await tabs.getByRole("button", { name: "Board" }).tap();
    await expect(
      plan
        .locator("[data-iori-plan-task]")
        .getByText("Check APK", { exact: true }),
    ).toBeVisible();
  },
);

test(
  "単独のCLIは定義を削除しても会話一覧に名前が残り、Boardから会話タブで元のCLIに戻る",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const launchGoal = await startTeam(page, app);
    await launchGoal("Release Android", "Check APK");
    const tabs = page.getByRole("navigation", { name: "Workspace" });
    const task = page
      .locator('[data-iori-view="board"] [data-iori-plan-task]')
      .getByText("Check APK", { exact: true });
    await tabs.getByRole("button", { name: "Board", exact: true }).tap();
    await expect(task).toBeVisible();
    const definition = await app.request("cli.definition.simple", {
      simple: { name: "校正", command: "node", modelArgument: "" },
    });
    assert.ok("cliId" in definition);
    const { cliId } = definition;
    const {
      terminal: { id: standalone },
    } = await app.request("cli.launch", { cliId, cwd: app.folder });
    await app.request("cli.definition.remove", { cliId });
    await tabs.getByRole("button", { name: "Switch terminals" }).tap();
    const item = page.getByRole("menuitem", { name: /校正/ });
    await expect(item).toBeVisible();
    await expect(item).not.toContainText(cliId);
    await item.tap();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      standalone,
    );
    await tabs.getByRole("button", { name: "Board", exact: true }).tap();
    await expect(task).toBeVisible();
    await tabs.getByRole("button", { name: "Conversation", exact: true }).tap();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      standalone,
    );
    await page
      .locator('[data-iori-part="mobile-location"]')
      .getByRole("button", { name: /校正/ })
      .tap();
    await expect(page.getByRole("dialog")).not.toContainText("Release Android");
  },
);

test(
  "スマホの詳細画面の新しいタブで開始先を確認し、起動失敗後も再試行できる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const branch = "iori/worktree-c517b89a";
    git(app.folder, "branch", "-m", branch);
    await app.request("folders.open", { path: app.folder });
    await app.open(page);
    await page.getByRole("button", { name: branch, exact: true }).tap();
    const header = page.locator('[data-iori-part="mobile-location"]');
    const label = header.locator(`[data-iori-full-name="${branch}"]`);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 640 });
      await expect(label).toHaveText(/^iori.*b89a$/);
      await expect(label).toBeInViewport({ ratio: 1 });
    }
    await header.getByRole("button", { name: "New tab", exact: true }).tap();
    const picker = page.getByRole("dialog", { name: "New tab" });
    await expect(
      picker.getByRole("heading", {
        name: `Start in ${basename(app.folder)} · ${branch}`,
        exact: true,
      }),
    ).toBeVisible();
    await expect(picker).toContainText(app.folder);
    const cli = picker.getByRole("button", { name: app.cliId, exact: true });
    await app.faults.fail("cli.launch");
    await cli.tap();
    await expect(picker.getByRole("alert")).toContainText(
      "Could not start the CLI. Check its settings and try again.",
    );
    await app.faults.clear();
    await cli.tap();
    await expect(picker).toBeHidden();
    await expect(visibleTerminal(page)).toBeVisible();
    await expect(page.getByRole("alert")).toBeHidden();
  },
);

test(
  "一覧からCLIを起動できなくても別の会話に移らず、エラーを閉じて再試行できる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, true);
    await launch(page, app.cliId);
    const previous = await terminalId(visibleTerminal(page));
    await backToList(page);
    const start = page.getByRole("button", { name: "New tab", exact: true });
    const picker = page.getByRole("dialog", { name: "New tab" });
    const cli = picker.getByRole("button", { name: app.cliId, exact: true });
    const error = picker.getByRole("alert");
    await start.tap();
    await app.faults.fail("cli.launch");
    await cli.tap();
    await expect(error).toContainText(
      "Could not start the CLI. Check its settings and try again.",
    );
    await expect(visibleTerminal(page)).toBeHidden();
    await error.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(error).toBeHidden();
    await cli.tap();
    await expect(error).toBeVisible();
    await picker.getByRole("button", { name: "Cancel" }).tap();
    await expect(page.locator('[data-iori-view="mobile-list"]')).toBeVisible();
    await expect(page.getByRole("alert")).toBeHidden();
    await start.tap();
    await expect(cli).toBeEnabled();
    await expect(error).toBeHidden();
    await cli.tap();
    await expect(error).toBeVisible();
    await app.faults.clear();
    await cli.tap();
    expect(await terminalId(visibleTerminal(page))).not.toBe(previous);
    await expect(page.getByRole("alert")).toBeHidden();
  },
);

test(
  "リポジトリの＋でworktree作成を開き、既存のworktreeと通常フォルダーから新しいタブを開く",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const other = app.folder + "-other";
    await mkdir(other);
    await repository(app.folder);
    await app.request("folders.open", { path: app.folder });
    await app.request("folders.open", { path: other });
    await app.open(page);
    const list = page.locator('[data-iori-view="mobile-list"]');
    await list.getByRole("button", { name: "New worktree", exact: true }).tap();
    const creator = page.getByRole("dialog", { name: "New worktree" });
    await expect(creator).toBeVisible();
    await creator.getByRole("button", { name: "Cancel", exact: true }).tap();
    const launcher = page.getByRole("dialog", { name: "New tab" });
    for (const openMenu of [
      () => list.getByRole("button", { name: "main Menu", exact: true }).tap(),
      () => longPress(list.getByRole("button", { name: "main", exact: true })),
    ]) {
      await openMenu();
      await page.getByRole("menuitem", { name: "New tab", exact: true }).tap();
      await expect(
        launcher.getByRole("heading", {
          name: `Start in ${basename(app.folder)} · main`,
          exact: true,
        }),
      ).toBeVisible();
      await launcher.getByRole("button", { name: "Cancel", exact: true }).tap();
      await expect(launcher).toBeHidden();
    }
    await list.getByRole("button", { name: "New tab", exact: true }).tap();
    await expect(
      launcher.getByRole("heading", {
        name: `Start in ${basename(other)}`,
        exact: true,
      }),
    ).toBeVisible();
    await launcher.getByRole("button", { name: "Bash", exact: true }).tap();
    const id = await terminalId(visibleTerminal(page));
    const { terminals } = await app.request("terminal.list", {});
    expect(terminals.find((terminal) => terminal.id === id)?.cwd).toBe(other);
  },
);

test(
  "Boardから一覧へ戻って目標をQuick Openで検索し、別の会話から戻ると一覧を表示する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const launchGoal = await startTeam(page, app);
    await launchGoal("Review signatures", "Check installer");
    const parent = await launchGoal("Publish translations", "Check messages");
    await backToList(page);
    await page.getByRole("button", { name: "Board · Review signatures" }).tap();
    await expect(
      page
        .locator('[data-iori-view="board"] [data-iori-plan-task]')
        .getByText("Check installer", { exact: true }),
    ).toBeVisible();
    await backToList(page);
    await page.getByRole("button", { name: "Quick Open", exact: true }).tap();
    await page
      .locator('[data-iori-field="quick-open-all-input"]')
      .fill("translations");
    await page.getByRole("option", { name: /Publish translations/ }).tap();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      parent,
    );
    await app.back(page);
    await expect(page.locator('[data-iori-view="mobile-list"]')).toBeVisible();
  },
);
