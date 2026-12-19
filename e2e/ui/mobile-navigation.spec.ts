import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { basename } from "node:path";
import type { Page } from "@playwright/test";
import { createTeam, launch } from "./fixtures/journeys.ts";
import { repository } from "./support/reading.ts";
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
    await expect(page.locator('[data-iori-view="mobile-home"]')).toBeVisible();
    await page.getByRole("button", { name: /^Board · / }).tap();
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
      const group = page.getByRole("region", { name: "Running" });
      await expect(group.locator("[data-iori-running-terminal]")).toHaveCount(
        2,
      );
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

async function goHome(page: Page) {
  await page.getByRole("button", { name: "Open sidebar", exact: true }).tap();
  await page.getByRole("button", { name: "Home", exact: true }).tap();
  await expect(
    page.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
}

async function mobileTeam(page: Page, app: App) {
  const name = "Release team";
  await createTeam(app, { name });
  await app.open(page);
  await openFolder(page, app, true);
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

// Only the browser fixture can resize a phone during the journey.
function phoneWidths(platform: ClientPlatform) {
  return platform === "web" ? [390, 360, 320] : [];
}

test(
  "完了済みのチームが多数あっても実行中の目標と子を先頭に表示し、親・子・Boardを直接開ける",
  { tag: "@phone" },
  async ({ page, registeredApp: app, clientPlatform }) => {
    const launchGoal = await mobileTeam(page, app);
    const prefix =
      "Prepare the next release for publication by checking the changes in the installation guide and the signed packages for ";
    const history = [1, 2, 3, 4, 5, 6, 7, 7].map(
      (version) => prefix + `version ${version}`,
    );
    for (const goal of history)
      await launchGoal(goal, "Publish package", { done: true });
    const goal = prefix + "Android";
    const task = "Verify installation";
    const child =
      "Check whether the published package can be installed on a device running the previous release of Android";
    const parent = await launchGoal(goal, task, { child });
    await goHome(page);
    const home = page.locator('[data-iori-view="mobile-home"]');
    const active = home.getByRole("region", { name: "Running" });
    const recent = home.getByRole("region", { name: "Recent" });
    const title = active.getByTitle(goal, { exact: true });
    const chip = active.getByRole("button", { name: `Board · ${goal}` });
    const subtask = active.getByTitle(child, { exact: true });
    await expect(home.getByRole("heading", { level: 2 })).toHaveText([
      "Running",
      "Recent",
    ]);
    await expect(recent.getByRole("article")).toHaveCount(history.length);
    await expect(recent.getByText(/^Started /)).toHaveCount(2);
    await expect(chip).toContainText("Running 1");
    await expect(
      active.getByRole("button", { name: /Worker Check whether/ }),
    ).toBeVisible();
    for (const width of phoneWidths(clientPlatform)) {
      await page.setViewportSize({
        width,
        height: page.viewportSize()!.height,
      });
      await expect(title).toHaveText(/^Prepare.*….*Android$/);
      await expect(subtask).toHaveText(/^Check.*….*Android$/);
      await expect(recent.getByTitle(history[0], { exact: true })).toHaveText(
        /^Prepare.*….*version 1$/,
      );
      await expect(
        active.getByRole("button", { name: "More actions" }),
      ).toBeInViewport({ ratio: 1 });
      await expect(chip).toBeInViewport({ ratio: 1 });
      await expect(subtask).toBeInViewport({ ratio: 1 });
      await expect(
        recent.getByRole("button", { name: /^Board · / }).first(),
      ).toBeInViewport({ ratio: 1 });
    }
    await active.getByRole("button", { name: "More actions" }).tap();
    const detail = page.getByRole("dialog");
    await expect(detail.getByRole("heading", { name: goal })).toBeVisible();
    await expect(detail.getByText(app.folder, { exact: true })).toBeVisible();
    await app.back(page);
    await title.tap();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      parent,
    );
    await app.back(page);
    await subtask.tap();
    const { terminals } = await app.request("terminal.list", {});
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      terminals.find((item) => item.teamChild)!.id,
    );
    await app.back(page);
    await chip.tap();
    await expect(
      page.locator('[data-iori-view="board"]').getByText(task, { exact: true }),
    ).toBeVisible();
  },
);

test(
  "同じworktreeの目標別にBoardを開き、親・子・別の目標の会話を切り替えてもPlanが一致する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const launchGoal = await mobileTeam(page, app);
    const android = await launchGoal("Release Android", "Check APK");
    const windows = await launchGoal("Release Windows", "Check installer", {
      child: "Check signatures",
    });
    await goHome(page);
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
    await expect(plan.getByText("Check APK", { exact: true })).toBeVisible();
    await goHome(page);
    await page.getByRole("button", { name: "Board · Release Windows" }).tap();
    await expect(
      plan.getByText("Check installer", { exact: true }),
    ).toBeVisible();
    await select(/Release Windows/, windows);
    const { terminals } = await app.request("terminal.list", {});
    const child = terminals.find((item) => item.teamChild)!.id;
    await select(/Check signatures/, child);
    await tabs.getByRole("button", { name: "Board" }).tap();
    await expect(
      plan.getByText("Check installer", { exact: true }),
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
    await expect(plan.getByText("Check APK", { exact: true })).toBeVisible();
  },
);

test(
  "単独のCLIは定義を削除しても会話一覧に名前が残り、Boardから会話タブで元のCLIに戻る",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const launchGoal = await mobileTeam(page, app);
    await launchGoal("Release Android", "Check APK");
    const tabs = page.getByRole("navigation", { name: "Workspace" });
    const task = page
      .locator('[data-iori-view="board"]')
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
  "ホームからCLIを起動できなくても別の会話に移らず、エラーを閉じて再試行できる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, true);
    await launch(page, app.cliId);
    const previous = await terminalId(visibleTerminal(page));
    await goHome(page);
    const start = page
      .locator("header")
      .getByRole("button", { name: "Start", exact: true });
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
    await expect(
      page.getByRole("heading", { name: "Home", exact: true }),
    ).toBeVisible();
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
  "ホームの＋でリポジトリとブランチを確認し、場所の選び直しやキャンセル後に別の場所でTerminalを開始する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const other = app.folder + "-other";
    await mkdir(other);
    await repository(app.folder);
    await app.request("folders.open", { path: app.folder });
    await app.request("folders.open", { path: other });
    await app.open(page);
    const folders = page.getByRole("region", { name: "Folders and worktrees" });
    const openLocations = async () => {
      await expect(
        folders.getByRole("button", { name: "Start", exact: true }),
      ).toHaveCount(2);
      await page
        .locator("header")
        .getByRole("button", { name: "Start", exact: true })
        .tap();
    };
    const choose = async (path: string) => {
      const picker = page.getByRole("dialog", { name: "Select a location" });
      await picker
        .getByRole("option")
        .filter({ has: page.getByText(path, { exact: true }) })
        .tap();
      const launcher = page.getByRole("dialog", { name: "New tab" });
      await expect(
        launcher.getByRole("heading", {
          name: `Start in ${basename(path)}${path === app.folder ? " · main" : ""}`,
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        launcher.getByRole("button", { name: "Bash", exact: true }),
      ).toBeVisible();
      return launcher;
    };
    await openLocations();
    const first = await choose(app.folder);
    await first.getByRole("button", { name: "Back", exact: true }).tap();
    const changed = await choose(other);
    await changed.getByRole("button", { name: "Cancel", exact: true }).tap();
    await expect(changed).toBeHidden();
    await openLocations();
    const second = await choose(other);
    await second.getByRole("button", { name: "Bash", exact: true }).tap();
    const id = await terminalId(visibleTerminal(page));
    const { terminals } = await app.request("terminal.list", {});
    expect(terminals.find((terminal) => terminal.id === id)?.cwd).toBe(other);
  },
);

test(
  "Boardからホームへ戻って目標をQuick Openで検索し、別の会話から戻るとホームを表示する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const launchGoal = await mobileTeam(page, app);
    await launchGoal("Review signatures", "Check installer");
    const parent = await launchGoal("Publish translations", "Check messages");
    await goHome(page);
    await page.getByRole("button", { name: "Board · Review signatures" }).tap();
    await expect(
      page
        .locator('[data-iori-view="board"]')
        .getByText("Check installer", { exact: true }),
    ).toBeVisible();
    await goHome(page);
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
    await expect(page.locator('[data-iori-view="mobile-home"]')).toBeVisible();
  },
);
