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
      "--plan",
      String(n),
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
    firstWorkingTask: task("Verify package 2"),
    lastWorkingTask: task("Verify package 16"),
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
  const parentId = await terminalId(visibleTerminal(page));
  await app.terminalText(parentId, "ACTOR_PROMPT:");
  const run = async (id: string, command: string[]) => {
    await app.input(parentId, JSON.stringify({ id, command }) + "\r");
    const output = await app.terminalText(
      parentId,
      new RegExp(`ACTOR_RESULT:${id}:.*\\r?\\n`),
    );
    const line = output.match(
      new RegExp(`ACTOR_RESULT:${id}:([^\\r\\n]+)`),
    )?.[1];
    expect(line).toBeDefined();
    const result = JSON.parse(line!) as {
      ok: boolean;
      data?: { child?: string };
    };
    expect(result.ok).toBe(true);
    return result;
  };
  const openBoard = async () => {
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-board"]').click();
  };
  return { run, openBoard, parentId };
}

test(
  "PCのBoardはPlanを左、Agentsを右に並べ、Activityを折りたたんでおく",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1280, height: 840 });
    const { board, firstWorkingTask, firstAgent, lastWorkingTask } =
      await openReleaseBoard(page, app, { agents: packages.length });
    await expect(board.getByRole("tab")).toHaveCount(0);
    const plan = board.locator("[data-iori-board-plan]");
    const agents = board.locator("[data-iori-board-agents]");
    await expect(
      plan.getByRole("heading", { name: "Plan 16", exact: true }),
    ).toBeVisible();
    await expect(
      agents.getByRole("heading", { name: /^Agents/ }),
    ).toBeVisible();
    expect((await plan.boundingBox())!.x).toBeLessThan(
      (await agents.boundingBox())!.x,
    );

    const orderedTasks = board.locator("[data-iori-plan-task]");
    await expect(orderedTasks).toContainText(
      packages.map((number) => `Task ${number}`),
    );
    await expect(orderedTasks.first()).toContainText("Verify package 1");
    await expect(orderedTasks.nth(1)).toContainText("Verify package 2");
    await expect(orderedTasks.last()).toContainText("Verify package 16");

    const agentEntries = board.locator(
      "[data-iori-board-agents] [data-iori-board-orchestrator], [data-iori-board-agents] [data-iori-board-agent]",
    );
    await expect(agentEntries.first()).toContainText("Orchestrator");
    await expect(agentEntries.nth(1)).toContainText("Review build 1");
    // Plan task headings do not duplicate the elapsed time shown on agent rows.
    await expect(
      board.locator("[data-iori-plan-task] > div:first-child time"),
    ).toHaveCount(0);
    await expect(firstWorkingTask).toBeVisible();
    await expect(lastWorkingTask).toBeVisible();

    const activityToggle = board.locator('[data-iori-action="board-activity"]');
    await expect(activityToggle).toBeVisible();
    await expect(activityToggle).toHaveAttribute("aria-expanded", "false");
    await expect(board.locator("[data-iori-board-activity]")).toHaveCount(0);
    await activityToggle.click();
    const activity = board.locator("[data-iori-board-activity]");
    await expect(activity).toBeVisible();
    await expect(
      activity.locator("[data-iori-board-activity-date]"),
    ).toHaveCount(1);

    const linkedTask = board.locator('[data-iori-plan-task="1"]');
    await firstAgent.hover();
    await expect(linkedTask).toHaveClass(/bg-accent\/55/);
    await linkedTask.hover();
    await expect(firstAgent).toHaveClass(/bg-accent\/55/);
  },
);

test(
  "長い目標を2行で折りたたみ、PC追従ヘッダーのPopoverとActivity全文を確認できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1280, height: 540 });
    const { board, firstAgent, firstWorkingTask, lastWorkingTask } =
      await openReleaseBoard(page, app, {
        longGoal: true,
      });
    await expect(firstWorkingTask).toBeInViewport({ ratio: 1 });
    const currentGoal = board
      .locator("header")
      .getByText(updatedGoal, { exact: true });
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
    await captureBoardScreenshot(page, "board-pc-1280-long-goal-expanded.png");
    await showLess.click();
    await expect(showAll).toBeVisible();
    await expect(
      board.getByRole("button", { name: /Goal updated after your request/ }),
    ).toHaveCount(0);
    await expect(board.getByText(`Previous goal · ${goal}`)).toHaveCount(0);
    await expect(currentGoal).toHaveJSProperty("innerText", updatedGoal);

    const activityToggle = board.locator('[data-iori-action="board-activity"]');
    await expect(activityToggle).toHaveAttribute("aria-expanded", "false");
    await activityToggle.click();
    const activity = board.locator("[data-iori-board-activity]");
    await expect(activity).toBeVisible();
    const goalActivity = board.locator(
      '[data-iori-board-activity-item="goal"]',
    );
    await expect(goalActivity).toHaveCount(2);
    const initialGoalEntry = goalActivity.nth(0);
    const latestGoalEntry = goalActivity.nth(1);
    await expect(initialGoalEntry).toContainText("Goal set");
    await expect(initialGoalEntry).toContainText("Review the release packages");
    await expect(
      initialGoalEntry.getByRole("button", { name: "Show all", exact: true }),
    ).toHaveCount(0);
    await expect(latestGoalEntry).toContainText("Goal updated");
    const latestGoalText = latestGoalEntry.locator("p");
    await expect(latestGoalText).toBeVisible();
    await expect(latestGoalText).toContainText(
      "For package 16, check the release notes",
    );
    await expect(
      latestGoalEntry.getByRole("button", { name: "Show all", exact: true }),
    ).toHaveCount(0);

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

    await lastWorkingTask.scrollIntoViewIfNeeded();
    await expect(lastWorkingTask).toBeInViewport({ ratio: 1 });
    await expect(board).not.toHaveJSProperty("scrollTop", 0);
    await expect(firstWorkingTask).not.toBeInViewport();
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
  "低い画面ではPlanとAgentsを含むBoard全体を縦にスクロールできる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1440, height: 540 });
    const { board, firstWorkingTask, lastWorkingTask } = await openReleaseBoard(
      page,
      app,
      { agents: packages.length },
    );
    await expect(
      board.locator("[data-iori-board-plan]").getByRole("heading", {
        name: "Plan 16",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      board.locator("[data-iori-board-agents]").getByRole("heading", {
        name: /^Agents/,
      }),
    ).toBeVisible();
    const currentGoal = board
      .locator("header")
      .getByText(goal, { exact: true });
    await expect(currentGoal).toBeInViewport({ ratio: 1 });
    await expect(currentGoal).toHaveJSProperty("innerText", goal);
    await expect(firstWorkingTask).toBeInViewport({ ratio: 1 });
    await lastWorkingTask.hover();
    await page.mouse.wheel(0, 1800);
    await expect(board).not.toHaveJSProperty("scrollTop", 0);
    await expect(currentGoal).not.toBeInViewport();
    await expect(firstWorkingTask).not.toBeInViewport();
    await expect(
      board.locator("[data-iori-board-sticky-header]"),
    ).toBeVisible();
  },
);

test(
  "スマホのBoardはAgentsをPlanの上に置き、完了タスクを折りたたんでTask Nから開ける",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { board, firstAgent, lastAgent, lastWorkingTask } =
      await openReleaseBoard(page, app, {
        mobile: true,
        longGoal: true,
        agents: packages.length,
      });
    await expect(board.getByRole("tab")).toHaveCount(0);
    const planBounds = (await board
      .locator("[data-iori-board-plan]")
      .boundingBox())!;
    const agentsBounds = (await board
      .locator("[data-iori-board-agents]")
      .boundingBox())!;
    expect(agentsBounds.y).toBeLessThan(planBounds.y);
    await lastWorkingTask.scrollIntoViewIfNeeded();
    await expect(lastWorkingTask).toBeInViewport({ ratio: 1 });
    await expect(board).not.toHaveJSProperty("scrollTop", 0);
    // Sticky header stays hidden on mobile even after scrolling past <header>.
    await expect(board.locator("[data-iori-board-sticky-header]")).toBeHidden();

    const finished = board.locator(
      '[data-iori-action="board-completed-tasks"]',
    );
    await expect(finished).toContainText("1 Finished");
    await expect(finished).toHaveAttribute("aria-expanded", "false");
    await expect(board.locator('[data-iori-plan-task="1"]')).toHaveCount(0);
    const firstTaskJump = firstAgent.locator(
      '[data-iori-action="board-agent-jump-task"]',
    );
    await expect(firstTaskJump).toHaveAttribute(
      "data-iori-target-plan-task",
      "1",
    );
    await firstTaskJump.tap();
    await expect(finished).toHaveAttribute("aria-expanded", "true");
    const finishedTask = board.locator('[data-iori-plan-task="1"]');
    await expect(finishedTask).toBeInViewport();
    await finished.tap();
    await expect(finishedTask).toHaveCount(0);
    await finished.tap();
    await expect(finishedTask).toBeVisible();

    await lastAgent.scrollIntoViewIfNeeded();
    await expect(lastAgent).toBeInViewport({ ratio: 1 });
    await lastAgent.getByTitle("Task history").first().tap();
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
  "Planは状態順の中で追加・差し込み・move後の計画順を保ち、Agentsからは対応するタスクだけを強調する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1280, height: 840 });
    const { run, openBoard } = await openBoardTeam(
      page,
      app,
      "Board plan team",
    );
    const commands: [string, string[]][] = [
      ["set-goal", ["plan", "goal", "--body", goal]],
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
      [
        "add-after",
        ["plan", "add", "--title", "Inserted verification", "--after", "4"],
      ],
      ["move-implementation", ["plan", "move", "3", "--first"]],
      ["finish-notes", ["plan", "update", "4", "--state", "done"]],
      ["start-follow-up", ["plan", "update", "1", "--state", "in_progress"]],
      ["start-inserted", ["plan", "update", "6", "--state", "in_progress"]],
      ["start-early", ["plan", "update", "3", "--state", "in_progress"]],
      ["return-to-pending", ["plan", "update", "3", "--state", "pending"]],
      ["cancel-old", ["plan", "cancel", "5", "--reason", "Superseded"]],
      [
        "delegate-inserted",
        [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "Inserted verification",
          "--worktree",
          "parent",
          "--plan",
          "6",
          "--body",
          "Check the inserted task.",
        ],
      ],
      [
        "delegate-second-check",
        [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "Second check",
          "--worktree",
          "parent",
          "--plan",
          "6",
          "--body",
          "Check the inserted task again.",
        ],
      ],
      [
        "delegate-follow-up",
        [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "Active follow-up",
          "--worktree",
          "parent",
          "--plan",
          "1",
          "--body",
          "Check the follow-up.",
        ],
      ],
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
      "Task 6",
      "Task 1",
      "Task 3",
      "Task 2",
    ]);
    await expect(tasks).toContainText([
      "Write the release notes",
      "Inserted verification",
      "Review the result",
      "Implement the change",
      "Check the requirements",
    ]);
    const headings = board.locator("[data-iori-board-main] > section h2");
    await expect(headings).toContainText(["Plan", "Agents"]);

    const cancelled = board.locator('[data-iori-action="board-cancelled"]');
    await expect(cancelled).toContainText("1 Cancelled");
    await expect(cancelled).toHaveAttribute("aria-expanded", "false");
    await expect(board.locator('[data-iori-plan-task="5"]')).toHaveCount(0);
    await cancelled.click();
    await expect(board.locator('[data-iori-plan-task="5"]')).toContainText(
      "Drop the old approach · Superseded",
    );

    const agentEntries = board.locator(
      "[data-iori-board-agents] [data-iori-board-orchestrator], [data-iori-board-agents] [data-iori-board-agent]",
    );
    await expect(agentEntries).toContainText([
      "Orchestrator",
      "Inserted verification",
      "Second check",
      "Active follow-up",
      "Unplanned task",
    ]);
    const secondAgent = board
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Second check" });
    // The second row also shows the title of its Plan task.
    const insertedAgent = board
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Inserted verification" })
      .filter({ hasNotText: "Second check" });
    const highlighted = /bg-accent\/55/;
    const insertedTask = board.locator('[data-iori-plan-task="6"]');
    await insertedAgent.hover();
    await expect(insertedTask).toHaveClass(highlighted);
    await expect(secondAgent).not.toHaveClass(highlighted);
    await insertedTask.hover();
    await expect(insertedAgent).toHaveClass(highlighted);
    await expect(secondAgent).toHaveClass(highlighted);
    const jump = insertedAgent.locator(
      '[data-iori-action="board-agent-jump-task"]',
    );
    await expect(jump).toHaveAttribute("data-iori-target-plan-task", "6");
    await jump.click();
    await expect(insertedTask).toHaveClass(highlighted);

    const activityToggle = board.locator('[data-iori-action="board-activity"]');
    await expect(activityToggle).toHaveAttribute("aria-expanded", "false");
    await expect(board.locator("[data-iori-board-activity]")).toHaveCount(0);
    await activityToggle.click();
    const activity = board.locator("[data-iori-board-activity]");
    await expect(activity).toBeVisible();
    await expect(
      activity.getByText("Your request", { exact: true }),
    ).toBeVisible();
    await expect(activity).toContainText("Inserted verification");
    await expect(activity).toContainText("Check the requirements");
    await expect(activity).toContainText("Started");
    await expect(activity).toContainText("Not started");
    await expect(activity).toContainText("Done");
    await expect(activity).toContainText("Cancelled");
    await expect(activity).not.toContainText("Started when delegated");
    const activityItems = activity.locator("[data-iori-board-activity-item]");
    await expect(activityItems.first()).toContainText("Goal set");
    await expect(activityItems.last()).toContainText("Superseded");
  },
);

test(
  "キャンセルしたタスクは折りたたまれ、Task Nから開いて担当の履歴と停止を操作できる",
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
    const cancelled = board.locator('[data-iori-action="board-cancelled"]');
    await expect(cancelled).toContainText("1 Cancelled");
    await expect(cancelled).toHaveAttribute("aria-expanded", "false");
    await expect(board.locator('[data-iori-plan-task="1"]')).toHaveCount(0);
    const row = board.locator("[data-iori-board-agent]");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Cancelled work");
    await expect(row).toContainText("Running");
    await row.getByTitle("Task history").first().click();
    const history = taskHistory(page);
    await expect(history).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(history).toBeHidden();
    const jump = row.locator('[data-iori-action="board-agent-jump-task"]');
    await expect(jump).toHaveAttribute("data-iori-target-plan-task", "1");
    await jump.click();
    const cancelledTask = board.locator('[data-iori-plan-task="1"]');
    await expect(cancelled).toHaveAttribute("aria-expanded", "true");
    await expect(cancelledTask).toContainText(
      "Cancelled work · No longer needed",
    );
    await row
      .getByRole("button", { name: "Child actions Cancelled work" })
      .click();
    await page.getByRole("menuitem", { name: "Stop child" }).click();
    await expect(row).toContainText("Stopped");
  },
);

test(
  "完了したTaskの担当は失敗も含めてAgents下部の折りたたみに移り、Task Nと履歴を開ける",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { run, openBoard, parentId } = await openBoardTeam(
      page,
      app,
      "Board finished team",
    );
    const delegate = async (
      title: string,
      { plan = [] as string[], worktree = "parent" } = {},
    ) => {
      const { data } = await run(title.replaceAll(" ", "-"), [
        "delegate",
        "--role",
        "Worker",
        "--difficulty",
        "medium",
        "--title",
        title,
        "--worktree",
        worktree,
        ...plan,
        "--body",
        "Work on this task.",
      ]);
      expect(data?.child).toBeDefined();
      return data!.child!;
    };
    await run("add-task", ["plan", "add", "--title", "Finish the release"]);
    const checkpoint = "Signing the packages";
    await run("start-task", [
      "plan",
      "update",
      "1",
      "--state",
      "in_progress",
      "--checkpoint",
      checkpoint,
    ]);
    const accepted = await delegate("Sign packages", {
      plan: ["--plan", "1"],
    });
    // The worktree does not exist, so this child fails to start.
    await delegate("Upload packages", {
      plan: ["--plan", "1"],
      worktree: "missing",
    });
    const unplanned = await delegate("Check notes");
    await run("finish-child", [
      "finish",
      accepted,
      "--decision",
      "accept",
      "--reason",
      "Verified",
      "--worktree",
      "keep",
    ]);
    await openBoard();

    const board = page.locator('[data-iori-view="board"]');
    const task = board.locator('[data-iori-plan-task="1"]');
    const agents = board.locator(
      "[data-iori-board-agents] [data-iori-board-agent]",
    );
    const agent = (title: string) =>
      agents.filter({ has: page.getByText(title, { exact: true }) });
    const jump = (title: string) =>
      agent(title).locator('[data-iori-action="board-agent-jump-task"]');
    const finished = board.locator('[data-iori-action="board-finished"]');
    await expect(task.getByText(checkpoint, { exact: true })).toBeVisible();
    await expect(finished).toHaveText("1 Finished");
    await expect(finished).toHaveAttribute("aria-expanded", "false");
    await expect(agents).toHaveCount(2);
    await expect(agent("Upload packages")).toContainText("Failed");

    // Stopping a child after the plan change makes the Board reload right away.
    for (const [id, command] of [
      ["finish-task", ["plan", "update", "1", "--state", "done"]],
      ["stop-child", ["stop", unplanned]],
    ])
      await app.input(parentId, JSON.stringify({ id, command }) + "\r");
    await expect(finished).toHaveText("1 Finished · 1 Stopped · 1 Failed");
    await expect(agents).toHaveCount(0);
    await expect(task).toContainText("Finish the release");
    await expect(task.getByText(checkpoint, { exact: true })).toHaveCount(0);

    await finished.click();
    await expect(agents).toHaveCount(3);
    for (const title of ["Sign packages", "Upload packages"])
      await expect(jump(title)).toHaveText("Task 1");
    await expect(jump("Check notes")).toHaveCount(0);
    await jump("Upload packages").click();
    await expect(task).toHaveClass(/bg-accent\/55/);
    await agent("Sign packages").getByTitle("Task history").first().click();
    await expect(
      taskHistory(page)
        .getByRole("navigation", { name: "Message list" })
        .getByRole("button")
        .last(),
    ).toContainText("Accepted");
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
      .getByText("Short task", { exact: true });
    const badge = board
      .locator("[data-iori-plan-task]")
      .filter({ hasText: longAddedTitle })
      .getByText("Added", { exact: true });
    const longTitle = badge.locator("xpath=../..");
    await expect(longTitle).toContainText(longAddedTitle);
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
