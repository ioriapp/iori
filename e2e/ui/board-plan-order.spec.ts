import { join } from "node:path";
import type { Page } from "@playwright/test";
import { limitKey } from "../../packages/protocol/src/index.ts";
import { createTeam, launch } from "./fixtures/journeys.ts";
import { taskHistory } from "./fixtures/task-history.ts";
import {
  type App,
  test,
  expect,
  openFolder,
  visibleTerminal,
  terminalId,
  sendLine,
} from "./fixtures/test.ts";

const goal = "Review the release packages\n\nCheck the upgrade path.";
async function captureBoardScreenshot(page: Page, name: string) {
  const dir = process.env.IORI_BOARD_SCREENSHOT_DIR;
  if (!dir) return;
  await page.screenshot({
    path: join(dir, name),
    animations: "disabled",
  });
}
const packages = Array.from({ length: 16 }, (_, index) => index + 1);
const updatedGoal = packages
  .map(
    (n) =>
      `For package ${n}, check the release notes, signatures and upgrade path from the previous version.`,
  )
  .join("\n\n");
const longAddedTitle =
  "Review the release notes, signatures, and upgrade path for every supported platform before publishing";

async function openReleaseBoard(
  page: Page,
  app: App,
  { mobile = false, longGoal = false, agents = 1 } = {},
) {
  const name = "Release team";
  const team = await createTeam(app, { name, makeDefault: false });
  await app.request("teams.settings", {
    defaultTeam: team.id,
    limits: { [limitKey(app.cliId, "cli")]: "2" },
  });
  await app.open(page);
  await openFolder(page, app, mobile);
  await launch(page, name);
  const parent = await terminalId(visibleTerminal(page));
  await app.terminalText(parent, "ACTOR_PROMPT:");

  const commands = [["plan", "goal", "--body", goal]];
  if (longGoal) {
    commands.push(["plan", "goal", "--request", "--body", updatedGoal]);
  }
  for (const n of packages)
    commands.push(["plan", "add", "--title", `Verify package ${n}`]);
  commands.push(["plan", "update", "1", "--state", "done"]);
  for (const n of packages.slice(0, agents))
    commands.push([
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      `Review build ${n}`,
      "--worktree",
      "parent",
      "--body",
      "Check the package.",
    ]);
  await app.input(
    parent,
    commands
      .map((command, id) => JSON.stringify({ id, command }) + "\r")
      .join(""),
  );
  await app.terminalText(
    parent,
    new RegExp(`ACTOR_RESULT:${commands.length - 1}:.*"ok":true`),
  );

  if (mobile) {
    await page
      .getByRole("navigation", { name: "Workspace" })
      .getByRole("button", { name: "Board" })
      .tap();
  } else {
    await page.getByRole("tab", { name: "Board", exact: true }).click();
  }
  const board = page.locator('[data-iori-view="board"]');
  const task = (title: string) =>
    board.locator("[data-iori-plan-task]").filter({ hasText: title });
  const agent = (title: string) =>
    board
      .locator("[data-iori-board-agent]")
      .filter({ has: page.getByText(title, { exact: true }) });
  return {
    board,
    task,
    agent,
    firstAgent: agent("Review build 1"),
    lastAgent: agent("Review build 16"),
    firstPendingTask: task("Verify package 2"),
    lastPendingTask: task("Verify package 16"),
  };
}

async function openBoardTeam(page: Page, app: App, name: string) {
  await createTeam(app, { name });
  await app.open(page);
  await openFolder(page, app);
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page
    .locator('[data-iori-view="workspace-start"]')
    .getByRole("button", { name, exact: true })
    .click();
  const terminal = visibleTerminal(page);
  const parentId = await terminalId(terminal);
  await app.terminalText(parentId, "ACTOR_PROMPT:");
  const run = async (id: string, command: string[]) => {
    await sendLine(terminal, JSON.stringify({ id, command }));
    const result = await app.terminalText(
      parentId,
      new RegExp(`ACTOR_RESULT:${id}:.*\\r?\\n`),
    );
    expect(result).toContain('"ok":true');
  };
  const openBoard = async () => {
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-board"]').click();
  };
  return { run, openBoard };
}

test(
  "全幅1列のBoardでヘッダーと履歴を縦にまとめてスクロールでき、履歴は最初から開いて表示される",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { board, firstPendingTask, firstAgent, lastPendingTask } =
      await openReleaseBoard(page, app, { agents: packages.length });
    await expect(board.getByRole("tab")).toHaveCount(0);
    await expect(board.getByRole("heading", { name: "Agents" })).toHaveCount(0);
    await expect(board.locator("[data-iori-board-side]")).toHaveCount(0);
    const activity = board.locator("[data-iori-board-activity]");
    await expect(activity).toContainText("Activity");
    await expect(
      activity.locator("[data-iori-board-activity-date]"),
    ).toHaveCount(1);
    // When children are waiting on a concurrency limit, the inline roles bar is shown.
    await expect(
      board.locator('[data-iori-board-roles="inline"]'),
    ).toContainText("Worker");
    // Plan task headings do not duplicate the elapsed time shown on agent rows.
    await expect(
      board.locator("[data-iori-plan-task] > div:first-child time"),
    ).toHaveCount(0);
    const currentGoal = board
      .locator("header")
      .getByText(goal, { exact: true });
    const progress = board.getByRole("progressbar", { name: "Plan" });
    await expect(currentGoal).toBeInViewport({ ratio: 1 });
    // Short goal with blank lines renders in full with no Show all toggle.
    await expect(
      board.locator("header").getByRole("button", {
        name: "Show all",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(progress).toBeInViewport({ ratio: 1 });
    await expect(firstPendingTask).toBeInViewport({ ratio: 1 });
    // Sticky header is absent at the top of the Board.
    await expect(board.locator("[data-iori-board-sticky-header]")).toHaveCount(
      0,
    );
    await firstPendingTask.hover();
    await page.mouse.wheel(0, 600);
    await expect(board).toHaveJSProperty("scrollTop", 600);
    // Sticky header appears after scrolling past <header> with zero layout shift
    // (the <header> remains offset by exactly the scroll distance of 600px).
    await expect(
      board.locator("[data-iori-board-sticky-header]"),
    ).toBeVisible();
    const boardBox = (await board.boundingBox())!;
    const headerBox = (await board.locator("header").boundingBox())!;
    expect(Math.round(boardBox.y - headerBox.y)).toBe(600);
    await page.mouse.wheel(0, 1400);
    await lastPendingTask.scrollIntoViewIfNeeded();
    await expect(lastPendingTask).toBeInViewport({ ratio: 1 });
    await firstAgent.scrollIntoViewIfNeeded();
    await expect(firstAgent).toBeInViewport({ ratio: 1 });
    await activity.scrollIntoViewIfNeeded();
    await expect(activity).toBeVisible();
  },
);

test(
  "Boardで15行超の目標を展開・折りたたみでき、追従ヘッダーのPopoverと履歴全文を確認して子の会話を開ける",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const { board, firstAgent, firstPendingTask, lastPendingTask } =
      await openReleaseBoard(page, app, {
        longGoal: true,
      });
    await expect(firstPendingTask).toBeInViewport({ ratio: 1 });
    const currentGoal = board
      .locator("header")
      .getByText(updatedGoal, { exact: true });
    const collapsedBox = (await currentGoal.boundingBox())!;
    const showAll = board.locator("header").getByRole("button", {
      name: "Show all",
      exact: true,
    });
    await expect(showAll).toBeVisible();
    await showAll.click();
    const showLess = board.locator("header").getByRole("button", {
      name: "Show less",
      exact: true,
    });
    await expect(showLess).toBeVisible();
    const expandedBox = (await currentGoal.boundingBox())!;
    expect(expandedBox.height).toBeGreaterThan(collapsedBox.height);
    await captureBoardScreenshot(page, "board-pc-1280-long-goal-expanded.png");
    await showLess.scrollIntoViewIfNeeded();
    await showLess.click();
    await expect(showAll).toBeVisible();
    // Duplicate previous-goal collapsible is removed from the header.
    await expect(
      board.getByRole("button", { name: /Goal updated after your request/ }),
    ).toHaveCount(0);
    await expect(board.getByText(`Previous goal · ${goal}`)).toHaveCount(0);
    await expect(
      board.locator("header").getByText(updatedGoal, { exact: true }),
    ).toHaveJSProperty("innerText", updatedGoal);
    await expect(firstPendingTask).toBeInViewport({ ratio: 1 });

    // Activity is ordered oldest-first and renders goal bodies in full without Show all.
    const goalActivity = board.locator(
      '[data-iori-board-activity-item="goal"]',
    );
    await expect(goalActivity).toHaveCount(2);
    const initialGoalEntry = goalActivity.nth(0);
    const latestGoalEntry = goalActivity.nth(1);
    await initialGoalEntry.scrollIntoViewIfNeeded();
    await expect(initialGoalEntry).toContainText("Goal set");
    await expect(initialGoalEntry).toContainText("Review the release packages");
    await expect(
      initialGoalEntry.getByRole("button", { name: "Show all", exact: true }),
    ).toHaveCount(0);
    await latestGoalEntry.scrollIntoViewIfNeeded();
    await expect(latestGoalEntry).toContainText("Goal updated");
    const latestGoalText = latestGoalEntry.locator("p");
    await expect(latestGoalText).toBeVisible();
    await expect(latestGoalText).toContainText(
      "For package 16, check the release notes",
    );
    await expect(
      latestGoalEntry.getByRole("button", { name: "Show all", exact: true }),
    ).toHaveCount(0);

    // Sticky header appears after scrolling past the header and opens full goal in a Popover
    // while keeping scroll position intact.
    const stickyHeader = board.locator("[data-iori-board-sticky-header]");
    await expect(stickyHeader).toBeVisible();
    const entryBoxBefore = (await latestGoalEntry.boundingBox())!;
    await stickyHeader
      .locator('[data-iori-action="board-sticky-goal"]')
      .click();
    const popover = page.locator('[data-slot="popover-content"]');
    await expect(popover).toBeVisible();
    await expect(popover).toContainText(
      "For package 1, check the release notes",
    );
    await expect(popover).toContainText(
      "For package 16, check the release notes",
    );
    const entryBoxAfter = (await latestGoalEntry.boundingBox())!;
    expect(entryBoxAfter.y).toBe(entryBoxBefore.y);
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden();

    await page.setViewportSize({ width: 960, height: 720 });
    await expect(board.getByRole("tab")).toHaveCount(0);
    await lastPendingTask.scrollIntoViewIfNeeded();
    await expect(lastPendingTask).toBeInViewport({ ratio: 1 });
    await expect(board).not.toHaveJSProperty("scrollTop", 0);
    await expect(firstPendingTask).not.toBeInViewport();
    await firstAgent.scrollIntoViewIfNeeded();
    await firstAgent
      .getByRole("button", { name: "Open Worker’s Terminal", exact: true })
      .click();
    await expect(
      page.getByRole("tab", {
        name: "Worker · Review build 1",
        selected: true,
      }),
    ).toBeVisible();
  },
);

test(
  "高さが限られる1列のBoardでは目標の段落がすべて見え、計画と担当をまとめてスクロールできる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1440, height: 540 });
    const { board, firstPendingTask } = await openReleaseBoard(page, app);
    const currentGoal = board
      .locator("header")
      .getByText(goal, { exact: true });
    await expect(currentGoal).toBeInViewport({ ratio: 1 });
    await expect(currentGoal).toHaveJSProperty("innerText", goal);
    await expect(firstPendingTask).toBeInViewport({ ratio: 1 });
    await firstPendingTask.hover();
    await page.mouse.wheel(0, 2000);
    await expect(board).not.toHaveJSProperty("scrollTop", 0);
    await expect(currentGoal).not.toBeInViewport();
    await expect(firstPendingTask).not.toBeInViewport();
  },
);

test(
  "スマホの1列Boardは計画と担当をまとめてスクロールでき、横向きの低い画面でも担当の履歴とTerminalを開ける",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { board, firstAgent, lastAgent, lastPendingTask } =
      await openReleaseBoard(page, app, {
        mobile: true,
        longGoal: true,
        agents: packages.length,
      });
    await expect(board.getByRole("tab")).toHaveCount(0);
    await lastPendingTask.scrollIntoViewIfNeeded();
    await expect(lastPendingTask).toBeInViewport({ ratio: 1 });
    await expect(board).not.toHaveJSProperty("scrollTop", 0);
    // Sticky header stays hidden on mobile even after scrolling past <header>.
    await expect(board.locator("[data-iori-board-sticky-header]")).toBeHidden();
    await lastAgent.scrollIntoViewIfNeeded();
    await expect(lastAgent).toBeInViewport({ ratio: 1 });
    await lastAgent.getByTitle("Task history").tap();
    const history = taskHistory(page);
    await expect(history).toBeVisible();
    await history.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(history).toBeHidden();

    await page.setViewportSize({ width: 844, height: 390 });
    await lastAgent.scrollIntoViewIfNeeded();
    await expect(lastAgent).toBeInViewport({ ratio: 0.99 });
    await firstAgent.scrollIntoViewIfNeeded();
    await expect(firstAgent).toBeInViewport({ ratio: 1 });
    await firstAgent
      .getByRole("button", { name: "Open Worker’s Terminal", exact: true })
      .tap();
    await expect(visibleTerminal(page)).toBeVisible();
    await expect(history).toBeHidden();
  },
);

test(
  "親のTerminalを開かずにBoardを見ると、表示した会話の親の完了だけが確認済みになる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const team = await createTeam(app, { name: "Board team" });
    await app.open(page);
    await openFolder(page, app);
    const completeParent = async () => {
      const { terminal } = await app.request("team.launch", {
        teamId: team.id,
        cwd: app.folder,
      });
      const row = page.locator(`[data-iori-terminal-row="${terminal.id}"]`);
      await expect(row.getByRole("img", { name: "Idle" })).toBeVisible();
      await app.input(
        terminal.id,
        JSON.stringify({ id: "start", hook: "UserPromptSubmit" }) +
          "\r" +
          JSON.stringify({ id: "finish", hook: "Stop" }) +
          "\r",
      );
      await expect(row.getByRole("img", { name: "Unread" })).toBeVisible();
      return row;
    };
    const other = await completeParent();
    const latest = await completeParent();
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Open conversation", exact: true }),
    ).toBeVisible();
    await expect(visibleTerminal(page)).toBeHidden();
    await expect(latest.getByRole("img", { name: "Idle" })).toBeVisible();
    await expect(other.getByRole("img", { name: "Unread" })).toBeVisible();
  },
);

test(
  "Boardは計画順に全タスクと取り消しを展開表示し、全幅共通1列で稼働枠を上部・履歴を下部に常時展開する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { run, openBoard } = await openBoardTeam(
      page,
      app,
      "Board plan team",
    );
    const commands: [string, string[]][] = [
      ["add-follow-up", ["plan", "add", "--title", "Review the result"]],
      [
        "add-verification",
        ["plan", "add", "--title", "Check the requirements"],
      ],
      [
        "add-implementation",
        ["plan", "add", "--title", "Implement the change"],
      ],
      [
        "add-notes",
        [
          "plan",
          "add",
          "--title",
          "Write the release notes",
          "--first",
          "--request",
        ],
      ],
      ["add-cancelled", ["plan", "add", "--title", "Drop the old approach"]],
      ["finish-verification", ["plan", "update", "2", "--state", "done"]],
      [
        "start-implementation",
        ["plan", "update", "3", "--state", "in_progress"],
      ],
      ["cancel-old", ["plan", "cancel", "5", "--reason", "Superseded"]],
      [
        "delegate-other",
        [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "Unplanned task",
          "--worktree",
          "parent",
          "--body",
          "Extra work.",
        ],
      ],
    ];
    for (const [id, command] of commands) await run(id, command);
    await openBoard();

    const board = page.locator('[data-iori-view="board"]');
    const tasks = board.locator("[data-iori-plan-task]");
    await expect(tasks).toHaveCount(5);
    await expect(tasks).toContainText([
      "Task 4",
      "Task 1",
      "Task 2",
      "Task 3",
      "Task 5",
    ]);
    await expect(tasks).toContainText([
      "Write the release notes",
      "Review the result",
      "Check the requirements",
      "Implement the change",
      "Drop the old approach · Superseded",
    ]);
    await expect(
      board.getByRole("heading", { name: "Other 1", exact: true }),
    ).toBeVisible();
    await expect(board.locator("[data-iori-board-agent]")).toContainText([
      "Unplanned task",
    ]);

    // Single column on all widths: roles bar is hidden when no role has a limit or waiting child,
    // and activity is always expanded below in oldest-first order.
    await expect(board.locator("[data-iori-board-side]")).toHaveCount(0);
    await expect(board.locator('[data-iori-board-roles="inline"]')).toHaveCount(
      0,
    );
    const activity = board.locator("[data-iori-board-activity]");
    await expect(activity).toBeVisible();
    await expect(
      board.locator('[data-iori-action="board-activity"]'),
    ).toHaveCount(0);
    await expect(
      activity.getByText("Your request", { exact: true }),
    ).toBeVisible();
    await expect(activity).toContainText("Write the release notes");
    await expect(activity).toContainText("Check the requirements");
    await expect(activity).toContainText("Started");
    await expect(activity).toContainText("Done");
    await expect(activity).toContainText("Cancelled");
    await expect(activity).not.toContainText("Started when delegated");
    const activityItems = activity.locator("[data-iori-board-activity-item]");
    await expect(activityItems.first()).toContainText("Review the result");
    await expect(activityItems.last()).toContainText("Superseded");

    // Narrow screen keeps the exact same single-column structure.
    await page.setViewportSize({ width: 820, height: 720 });
    await expect(board.locator('[data-iori-board-roles="inline"]')).toHaveCount(
      0,
    );
    await expect(activity).toBeVisible();
    await expect(activity).toContainText("Write the release notes");
  },
);

test(
  "取り消したタスクは計画位置にそのまま表示され、担当行から履歴と停止を操作できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { run, openBoard } = await openBoardTeam(
      page,
      app,
      "Board cancelled team",
    );
    await run("add-task", ["plan", "add", "--title", "Cancelled work"]);
    await run("delegate-task", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Cancelled work",
      "--worktree",
      "parent",
      "--plan",
      "1",
      "--body",
      "Work on this task.",
    ]);
    await run("cancel-task", [
      "plan",
      "cancel",
      "1",
      "--reason",
      "No longer needed",
    ]);
    await openBoard();
    const board = page.locator('[data-iori-view="board"]');
    await expect(board.locator("[data-iori-plan-task]")).toContainText(
      "Task 1",
    );
    await expect(board.locator("[data-iori-plan-task]")).toContainText(
      "Cancelled work · No longer needed",
    );
    const row = board.locator("[data-iori-board-agent]");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Cancelled work");
    await expect(row).toContainText("Running");
    await row.getByTitle("Task history").click();
    const history = taskHistory(page);
    await expect(history).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(history).toBeHidden();
    await row
      .getByRole("button", { name: "Child actions Cancelled work" })
      .click();
    await page.getByRole("menuitem", { name: "Stop child" }).click();
    await expect(row).toContainText("Stopped");
  },
);

test(
  "完了タスクも折りたたまれず計画順に展開表示される",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { run, openBoard } = await openBoardTeam(
      page,
      app,
      "Board finished team",
    );
    await run("add-task", ["plan", "add", "--title", "Finish the release"]);
    await run("finish-task", ["plan", "update", "1", "--state", "done"]);
    await openBoard();
    const board = page.locator('[data-iori-view="board"]');
    const task = board.locator('[data-iori-plan-task="1"]');
    await expect(task).toBeVisible();
    await expect(task).toContainText("Task 1");
    await expect(
      task.getByText("Finish the release", { exact: true }),
    ).toBeVisible();
  },
);

test(
  "複数行の追加タスク題名では追加バッジを題名の同じ行に置く",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 960, height: 720 });
    const { run, openBoard } = await openBoardTeam(
      page,
      app,
      "Board added team",
    );
    await run("add-short", ["plan", "add", "--title", "Short task"]);
    await run("add-long", [
      "plan",
      "add",
      "--title",
      longAddedTitle,
      "--first",
      "--request",
    ]);
    await openBoard();
    const board = page.locator('[data-iori-view="board"]');
    const shortTitle = board
      .locator("[data-iori-plan-task]")
      .filter({ hasText: "Short task" })
      .locator("span")
      .filter({ hasText: "Short task" });
    const longTitle = board
      .locator("[data-iori-plan-task]")
      .filter({ hasText: longAddedTitle })
      .locator("span")
      .filter({ hasText: longAddedTitle });
    const badge = longTitle.getByText("Added", { exact: true });
    await expect(badge).toBeVisible();
    const shortBox = (await shortTitle.boundingBox())!;
    const longBox = (await longTitle.boundingBox())!;
    const badgeBox = (await badge.boundingBox())!;
    expect(longBox.height).toBeGreaterThan(shortBox.height);
    expect(badgeBox.x).toBeGreaterThan(longBox.x);
    expect(badgeBox.y + badgeBox.height).toBeLessThanOrEqual(
      longBox.y + longBox.height + 1,
    );
  },
);

test(
  "Boardの読み込み失敗から再試行ボタンで回復できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { run, openBoard } = await openBoardTeam(
      page,
      app,
      "Board retry team",
    );
    await run("add-retry-task", [
      "plan",
      "add",
      "--title",
      "Verify retry recovery",
    ]);

    await app.faults.fail("teams.board");
    await openBoard();

    const board = page.locator('[data-iori-view="board"]');
    const alert = board.getByRole("alert");
    await expect(alert).toContainText("Could not load Board");
    const retryButton = board.getByRole("button", {
      name: "Retry",
      exact: true,
    });
    await expect(retryButton).toBeVisible();

    await app.faults.clear();
    await retryButton.click();

    await expect(page.locator("[data-iori-plan-task]")).toContainText([
      "Verify retry recovery",
    ]);
    await expect(alert).toHaveCount(0);
  },
);
