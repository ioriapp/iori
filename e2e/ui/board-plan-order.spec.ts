import type { Page } from "@playwright/test";
import { limitKey } from "../../packages/protocol/src/index.ts";
import { createTeam, launch } from "./fixtures/journeys.ts";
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
const packages = Array.from({ length: 16 }, (_, index) => index + 1);
const updatedGoal = packages
  .map(
    (n) =>
      `For package ${n}, check the release notes, signatures and upgrade path from the previous version.`,
  )
  .join("\n\n");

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
  return {
    board,
    firstTask: board.getByRole("button", { name: /Verify package 1\b/ }),
    lastTask: board.getByRole("button", { name: /Verify package 16/ }),
    firstAgent: board.getByText("Review build 1", { exact: true }),
  };
}

test(
  "Boardの2列表示でPlanとAgentsを個別にスクロールしても目標と進捗が残る",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { board, firstTask, firstAgent } = await openReleaseBoard(page, app, {
      agents: packages.length,
    });
    const lastAgent = board.getByText("Review build 16", { exact: true });
    const history = board.getByRole("button", { name: "Show all" });
    await expect(firstAgent).toBeInViewport({ ratio: 1 });
    const agentY = (await firstAgent.boundingBox())!.y;
    await firstTask.hover();
    await page.mouse.wheel(0, 2000);
    await expect(history).toBeInViewport({ ratio: 1 });
    await expect(firstTask).not.toBeInViewport();
    await expect(board.getByText(goal, { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(
      board.getByRole("progressbar", { name: "Plan" }),
    ).toBeInViewport({ ratio: 1 });
    expect((await firstAgent.boundingBox())!.y).toBe(agentY);

    const historyY = (await history.boundingBox())!.y;
    await firstAgent.hover();
    await page.mouse.wheel(0, 2000);
    await expect(lastAgent).toBeInViewport({ ratio: 1 });
    await expect(firstAgent).not.toBeInViewport();
    await expect(board.getByRole("heading", { name: "Agents" })).toBeInViewport(
      { ratio: 1 },
    );
    expect((await history.boundingBox())!.y).toBe(historyY);
  },
);

test(
  "Boardで長い目標と開いた直後の前の目標を段落ごとに読めて、1列の末尾から子の会話を開ける",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1260, height: 720 });
    const { board, firstTask, firstAgent } = await openReleaseBoard(page, app, {
      longGoal: true,
    });
    await expect(firstTask).toBeInViewport({ ratio: 1 });
    await board.getByText("Goal", { exact: true }).hover();
    await page.mouse.wheel(0, 2000);
    const updated = board.getByRole("button", {
      name: /Goal updated after your request/,
    });
    await expect(updated).toBeInViewport({ ratio: 1 });
    await updated.click();
    const previous = board.getByText(`Previous goal · ${goal}`);
    await expect(previous).toBeInViewport({ ratio: 1 });
    await expect(previous).toHaveJSProperty(
      "innerText",
      `Previous goal · ${goal}`,
    );
    await expect(
      board.getByText(updatedGoal, { exact: true }),
    ).toHaveJSProperty("innerText", updatedGoal);
    await expect(firstTask).toBeInViewport({ ratio: 1 });
    await expect(board).toHaveJSProperty("scrollTop", 0);

    await page.setViewportSize({ width: 960, height: 720 });
    await expect(board.getByRole("heading", { name: "Agents" })).toBeVisible();
    await firstAgent.scrollIntoViewIfNeeded();
    await expect(firstAgent).toBeInViewport({ ratio: 1 });
    await expect(board).not.toHaveJSProperty("scrollTop", 0);
    await expect(firstTask).not.toBeInViewport();
    await board
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Review build 1" })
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
  "高さが限られる2列のBoardでは目標の段落がすべて見え、PlanとAgentsをまとめてスクロールできる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1440, height: 540 });
    const { board, firstTask, firstAgent } = await openReleaseBoard(page, app);
    const currentGoal = board.getByText(goal, { exact: true });
    await expect(currentGoal).toBeInViewport({ ratio: 1 });
    await expect(currentGoal).toHaveJSProperty("innerText", goal);
    await expect(firstAgent).toBeInViewport({ ratio: 1 });
    await firstTask.hover();
    await page.mouse.wheel(0, 2000);
    await expect(board).not.toHaveJSProperty("scrollTop", 0);
    await expect(currentGoal).not.toBeInViewport();
    await expect(firstAgent).not.toBeInViewport();
  },
);

test(
  "スマホのBoardでAgentsの先頭を見てからPlanの元の位置に戻れ、横向きの低い画面でもタスクを開ける",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { board, lastTask, firstAgent } = await openReleaseBoard(page, app, {
      mobile: true,
      longGoal: true,
      agents: packages.length,
    });
    await lastTask.scrollIntoViewIfNeeded();
    await expect(lastTask).toBeInViewport({ ratio: 1 });
    await expect(board).not.toHaveJSProperty("scrollTop", 0);
    const taskY = (await lastTask.boundingBox())!.y;
    await board.getByRole("tab", { name: /Agents/ }).tap();
    await expect(firstAgent).toBeInViewport({ ratio: 1 });
    await expect(board).toHaveJSProperty("scrollTop", 0);
    await board.getByRole("tab", { name: "Plan" }).tap();
    await expect(lastTask).toBeInViewport({ ratio: 1 });
    expect((await lastTask.boundingBox())!.y).toBe(taskY);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(board.getByRole("heading", { name: "Agents" })).toBeVisible();
    await lastTask.scrollIntoViewIfNeeded();
    await expect(lastTask).toBeInViewport({ ratio: 1 });
    await expect(board).not.toHaveJSProperty("scrollTop", 0);
    await lastTask.tap();
    await expect(visibleTerminal(page)).toBeVisible();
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
      await expect(row.getByRole("img", { name: "Done" })).toBeVisible();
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
    await expect(other.getByRole("img", { name: "Done" })).toBeVisible();
  },
);

test(
  "BoardのPlanは状態順に並べ、同じ状態では計画の順を保つ",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: "Board plan team" });
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Board plan team", exact: true })
      .click();
    const terminal = visibleTerminal(page);
    const parentId = await terminalId(terminal);
    await app.terminalText(parentId, "ACTOR_PROMPT:");

    const commands = [
      ["add-follow-up", "add", "--title", "Review the result"],
      ["add-verification", "add", "--title", "Check the requirements"],
      ["add-implementation", "add", "--title", "Implement the change"],
      [
        "add-notes",
        "add",
        "--title",
        "Write the release notes",
        "--first",
        "--request",
      ],
      ["finish-verification", "update", "2", "--state", "done"],
      ["start-implementation", "update", "3", "--state", "in_progress"],
    ];
    for (const [id, ...args] of commands) {
      await sendLine(
        terminal,
        JSON.stringify({ id, command: ["plan", ...args] }),
      );
      const result = await app.terminalText(
        parentId,
        new RegExp(`ACTOR_RESULT:${id}:.*\\r?\\n`),
      );
      expect(result).toContain('"ok":true');
    }

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-board"]').click();
    await expect(page.locator("[data-iori-plan-task]")).toContainText([
      "Check the requirements",
      "Implement the change",
      "Write the release notes",
      "Review the result",
    ]);
    const board = page.locator('[data-iori-view="board"]');
    await expect(
      board
        .getByText("Task 4 · Write the release notes")
        .getByText("Your request", { exact: true }),
    ).toBeVisible();
    await expect(board).not.toContainText("Orchestrator updated the plan");
  },
);

test(
  "Boardの読み込み失敗から再試行ボタンで回復できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: "Board retry team" });
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Board retry team", exact: true })
      .click();
    const terminal = visibleTerminal(page);
    const parentId = await terminalId(terminal);
    await app.terminalText(parentId, "ACTOR_PROMPT:");

    await sendLine(
      terminal,
      JSON.stringify({
        id: "add-retry-task",
        command: ["plan", "add", "--title", "Verify retry recovery"],
      }),
    );
    const result = await app.terminalText(
      parentId,
      /ACTOR_RESULT:add-retry-task:.*\r?\n/,
    );
    expect(result).toContain('"ok":true');

    await app.faults.fail("teams.board");
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-board"]').click();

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
