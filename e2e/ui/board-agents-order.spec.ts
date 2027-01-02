import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { createTeam, launch } from "./fixtures/journeys.ts";
import { git, repository } from "./support/reading.ts";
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

async function actorCommand(
  app: App,
  parentId: string,
  id: string,
  command: unknown[],
) {
  await app.input(parentId, JSON.stringify({ id, command }) + "\r");
  const output = await app.terminalText(
    parentId,
    new RegExp(`ACTOR_RESULT:${id}:.*\\r?\\n`),
  );
  const line = output.match(new RegExp(`ACTOR_RESULT:${id}:([^\\r\\n]+)`))?.[1];
  expect(line).toBeDefined();
  const result = JSON.parse(line!) as {
    ok: boolean;
    data?: { task?: string; child?: string };
  };
  expect(result.ok, line).toBe(true);
  return result;
}

async function openBoardFromStart(page: Page) {
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page.locator('[data-iori-action="workspace-open-board"]').click();
}

test(
  "PlanのないBoardは委譲した順を保ち、状態が変わっても並び替えない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: "Board order team" });
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Board order team", exact: true })
      .click();
    const parentId = await terminalId(visibleTerminal(page));
    await app.terminalText(parentId, "ACTOR_PROMPT:");

    for (const [id, title] of [
      ["first", "First task"],
      ["second", "Second task"],
    ]) {
      await sendLine(
        visibleTerminal(page),
        JSON.stringify({
          id,
          command: [
            "delegate",
            "--role",
            "Worker",
            "--difficulty",
            "medium",
            "--title",
            title,
            "--worktree",
            "parent",
            "--body",
            "Work on this task.",
          ],
        }),
      );
      const result = await app.terminalText(
        parentId,
        new RegExp(`ACTOR_RESULT:${id}:.*\\r?\\n`),
      );
      expect(result).toContain('"ok":true');
    }

    const childRows = page.locator("[data-iori-child-id]");
    await expect(childRows).toHaveCount(0);
    const expand = page.getByRole("button", {
      name: "Expand Board",
      exact: true,
    });
    await expand.click();
    await expect(expand).toHaveCount(0);
    const firstRow = childRows.filter({ hasText: "First task" });
    const secondRow = childRows.filter({ hasText: "Second task" });
    await expect(firstRow).toBeVisible();
    await expect(secondRow).toBeVisible();
    const secondChildId = (await secondRow.getAttribute("data-iori-child-id"))!;

    await openBoardFromStart(page);
    const board = page.locator('[data-iori-view="board"]');
    await expect(
      board.getByRole("heading", { name: "Plan 0", exact: true }),
    ).toBeVisible();
    await expect(
      board.getByRole("heading", { name: "Agents 2", exact: true }),
    ).toBeVisible();
    const agentEntries = board.locator(
      "[data-iori-board-agents] [data-iori-board-orchestrator], [data-iori-board-agents] [data-iori-board-agent]",
    );
    await expect(agentEntries.first()).toContainText("Orchestrator");
    await expect(agentEntries.nth(1)).toContainText("First task");
    const agentRows = page.locator("[data-iori-board-agent]");
    await expect(agentRows).toContainText(["First task", "Second task"]);

    await secondRow.click();
    const secondTerminalId = await terminalId(visibleTerminal(page));
    await app.terminalText(secondTerminalId, "ACTOR_PROMPT:");
    await sendLine(
      visibleTerminal(page),
      JSON.stringify({
        id: "report",
        command: ["report", "--body", "SECOND_REPORT_DONE"],
      }),
    );
    await app.terminalText(secondTerminalId, "ACTOR_RESULT:report:");

    await page.locator('[data-iori-tab-kind="board"]').click();
    await expect(
      page.locator(`[data-iori-board-agent="${secondChildId}"]`),
    ).toContainText("Reported");
    await expect(agentRows).toContainText(["First task", "Second task"]);

    await secondRow.click();
    await sendLine(
      visibleTerminal(page),
      JSON.stringify({
        id: "question",
        edit: "question",
        approval: "question",
      }),
    );
    await app.terminalText(secondTerminalId, "QUESTIONS_OPEN");
    await page.locator('[data-iori-tab-kind="board"]').click();
    await expect(agentRows).toContainText(["First task", "Second task"]);
    await expect(
      page.locator(`[data-iori-board-agent="${secondChildId}"]`),
    ).toContainText("Question");
  },
);

test(
  "PlanがないBoardで稼働中の子が0件なら完了・停止の担当を開いて履歴と読み取り専用Terminalを確認でき、文字のドラッグ選択では履歴を開かない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: "Board ended team" });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Board ended team");
    const parentId = await terminalId(visibleTerminal(page));
    await app.terminalText(parentId, "ACTOR_PROMPT:");
    const finished = await actorCommand(app, parentId, "delegate-finished", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Finished task",
      "--worktree",
      "parent",
      "--body",
      "Complete this work.",
    ]);
    const stopped = await actorCommand(app, parentId, "delegate-stopped", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Stopped task",
      "--worktree",
      "parent",
      "--body",
      "Stop this work.",
    ]);
    const finishedId = finished.data!.child!;
    const stoppedId = stopped.data!.child!;
    await actorCommand(app, parentId, "finish-child", [
      "finish",
      finishedId,
      "--decision",
      "accept",
      "--reason",
      "Verified",
      "--worktree",
      "keep",
    ]);
    await actorCommand(app, parentId, "stop-child", ["stop", stoppedId]);

    await openBoardFromStart(page);
    const board = page.locator('[data-iori-view="board"]');
    await expect(
      board.getByRole("heading", { name: "Plan 0", exact: true }),
    ).toBeVisible();
    await expect(
      board.getByRole("heading", { name: "Agents 0", exact: true }),
    ).toBeVisible();
    const finishedToggle = board.locator('[data-iori-action="board-finished"]');
    await expect(finishedToggle).toBeVisible();
    await expect(finishedToggle).toHaveAttribute("aria-expanded", "false");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(board.locator("[data-iori-board-plan]")).toBeHidden();
    await expect(finishedToggle).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await finishedToggle.click();
    await expect(finishedToggle).toHaveAttribute("aria-expanded", "true");
    const finishedRow = board
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Finished task" });
    const stoppedRow = board
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Stopped task" });
    await expect(finishedRow).toBeVisible();
    await expect(stoppedRow).toContainText("Stopped");
    const history = taskHistory(page);
    const text = (await finishedRow
      .getByText("scripted-parent", { exact: true })
      .boundingBox())!;
    const middle = text.y + text.height / 2;
    await page.mouse.move(text.x + 1, middle);
    await page.mouse.down();
    await page.mouse.move(text.x + text.width - 1, middle, { steps: 5 });
    await page.mouse.up();
    await expect(history).toBeHidden();
    await finishedRow.getByTitle("Task history").first().click();
    await expect(history).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(history).toBeHidden();
    await stoppedRow
      .getByRole("button", {
        name: "Open Worker’s Terminal (read-only)",
        exact: true,
      })
      .click();
    await expect(
      visibleTerminal(page).getByText("Read-only", { exact: true }),
    ).toBeVisible();
  },
);

test(
  "Planの同じタスクに並列委譲した子は別々の行にし、同じタスクIDを引き継いだ担当は1行に集約する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: "Board task group team" });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Board task group team");
    const parentId = await terminalId(visibleTerminal(page));
    await app.terminalText(parentId, "ACTOR_PROMPT:");
    await actorCommand(app, parentId, "plan", [
      "plan",
      "add",
      "--title",
      "Release work",
    ]);
    const first = await actorCommand(app, parentId, "delegate-a", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "First attempt",
      "--worktree",
      "parent",
      "--plan",
      "1",
      "--body",
      "Do the first part.",
    ]);
    const second = await actorCommand(app, parentId, "delegate-b", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Parallel check",
      "--worktree",
      "parent",
      "--plan",
      "1",
      "--body",
      "Check in parallel.",
    ]);
    const childA = first.data!.child!;
    const childB = second.data!.child!;
    expect(first.data!.task).toBeDefined();
    await page
      .getByRole("button", { name: "Expand Board", exact: true })
      .click();
    await expect(
      page.locator(`[data-iori-child-id="${childA}"]`),
    ).toHaveAttribute("data-iori-child-state", "running");
    await expect(
      page.locator(`[data-iori-child-id="${childB}"]`),
    ).toHaveAttribute("data-iori-child-state", "running");
    const continued = await actorCommand(app, parentId, "continue-a", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Second attempt",
      "--worktree",
      "parent",
      "--continue",
      first.data!.task!,
      "--body",
      "Continue the first task.",
    ]);
    const continuedChild = continued.data!.child!;
    await actorCommand(app, parentId, "revise-b", [
      "send",
      childB,
      "--kind",
      "revise",
      "--body",
      "Check again.",
    ]);

    await openBoardFromStart(page);
    const rows = page.locator("[data-iori-board-agent]");
    await expect(rows).toHaveCount(2);
    const planTask = page.locator("[data-iori-plan-task]");
    await expect(planTask).toHaveCount(1);
    await expect(planTask).toContainText("Release work");
    await expect(rows).toContainText(["Second attempt", "Parallel check"]);
    const agents = page.locator("[data-iori-board-agents]");
    await expect(
      agents.locator("[data-iori-board-orchestrator]").first(),
    ).toContainText("Orchestrator");
    await expect(
      page.locator(`[data-iori-board-agent="${childA}"]`),
    ).toHaveCount(0);
    await expect(
      page.locator(`[data-iori-board-agent="${continuedChild}"]`),
    ).toContainText("Second attempt");
    await expect(
      page.locator(`[data-iori-board-agent="${childB}"]`),
    ).toContainText("Parallel check");
    await expect(
      page.locator(`[data-iori-board-agent="${childB}"]`),
    ).toContainText("Revisions 1");
  },
);

test(
  "BoardのAttentionは親自身の承認待ちにもインラインのAllow・Denyを表示して回答できる",
  { tag: "@desktop" },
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
    await createTeam(app, { name: "Board approval team", cli: "claude" });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Board approval team");
    const parent = await terminalId(visibleTerminal(page));
    await app.terminalText(parent, "APPROVAL_READY");
    await app.input(
      parent,
      JSON.stringify({ id: "allow-request", command: "echo parent approval" }) +
        "\r",
    );
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    const row = page
      .locator('[data-iori-board-attention="approval"]')
      .filter({ hasText: "echo parent approval" });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Orchestrator");
    const allow = row.getByRole("button", { name: "Allow", exact: true });
    const deny = row.getByRole("button", { name: "Deny", exact: true });
    await expect(allow).toBeEnabled();
    await expect(deny).toBeEnabled();
    expect((await allow.boundingBox())!.x).toBeLessThan(
      (await deny.boundingBox())!.x,
    );
    await allow.click();
    await expect(row.getByRole("status")).toHaveText("Allowed");

    await app.input(
      parent,
      JSON.stringify({ id: "deny-request", command: "echo deny command" }) +
        "\r",
    );
    const second = page
      .locator('[data-iori-board-attention="approval"]')
      .filter({ hasText: "echo deny command" });
    await expect(second).toBeVisible();
    await second.getByRole("button", { name: "Deny", exact: true }).click();
    await expect(second.getByRole("status")).toHaveText("Denied");
  },
);

test(
  "Boardの担当行のメニューから子を停止すると、読み取り専用のTerminalを開ける",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: "Board stop team" });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Board stop team");
    const parentId = await terminalId(visibleTerminal(page));
    await app.terminalText(parentId, "ACTOR_PROMPT:");
    const delegated = await actorCommand(app, parentId, "delegate", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Stoppable task",
      "--worktree",
      "parent",
      "--body",
      "Work until stopped.",
    ]);
    const childId = delegated.data!.child!;
    await openBoardFromStart(page);
    const row = page.locator(`[data-iori-board-agent="${childId}"]`);
    await expect(row).toBeVisible();
    const openTerminal = row.getByRole("button", {
      name: "Open Worker’s Terminal",
      exact: true,
    });
    await expect(openTerminal).toBeVisible();
    await openTerminal.click();
    const childTerminalId = await terminalId(visibleTerminal(page));
    await app.terminalText(childTerminalId, "ACTOR_READY");
    await app.terminalText(childTerminalId, "ACTOR_PROMPT");
    await page.locator('[data-iori-tab-kind="board"]').click();

    await row
      .getByRole("button", { name: "Child actions Stoppable task" })
      .click();
    await page.getByRole("menuitem", { name: "Stop child" }).click();
    const stoppedLabel = row.getByText("Stopped · User action", {
      exact: true,
    });
    await expect(stoppedLabel).toBeVisible();
    await stoppedLabel.click();
    const history = taskHistory(page);
    await expect(history).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(history).toBeHidden();
    const readOnly = row.getByRole("button", {
      name: "Open Worker’s Terminal (read-only)",
      exact: true,
    });
    await expect(readOnly).toBeVisible();
    await readOnly.click();
    const terminal = visibleTerminal(page);
    await expect(
      terminal.getByText("Read-only", { exact: true }),
    ).toBeVisible();
    await app.terminalText(await terminalId(terminal), "ACTOR_READY");
  },
);

test(
  "Boardの変更量は、残っている子のworktreeではブランチ全体を、削除後は子の全コミットの差分を開き、コミットがなければ押せない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1280, height: 844 });
    await repository(app.folder);
    await createTeam(app, { name: "Board diff team" });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Board diff team");
    const parentId = await terminalId(visibleTerminal(page));
    await app.terminalText(parentId, "ACTOR_PROMPT:");
    const board = page.locator('[data-iori-view="board"]');
    const row = (child: string) =>
      board.locator(`[data-iori-board-agent="${child}"]`);
    const boardTab = page.locator('[data-iori-tab-kind="board"]');
    const delegate = async (id: string, title: string) => {
      const { data } = await actorCommand(app, parentId, id, [
        "delegate",
        "--role",
        "Worker",
        "--difficulty",
        "medium",
        "--title",
        title,
        "--worktree",
        "new",
        "--body",
        "Work on this task.",
      ]);
      return data!.child!;
    };
    const runningChild = async (child: string) => {
      await expect(
        page.locator(`[data-iori-child-id="${child}"]`),
      ).toHaveAttribute("data-iori-child-state", "running");
      const { agents } = await app.request("teams.board", { cwd: app.folder });
      return { child, cwd: agents.find((agent) => agent.id === child)!.cwd! };
    };
    const first = await delegate("delegate-commits", "Commit twice");
    await page
      .getByRole("button", { name: "Expand Board", exact: true })
      .click();
    const committed = await runningChild(first);
    for (const name of ["first", "second"]) {
      await writeFile(join(committed.cwd, `${name}.txt`), `${name} change\n`);
      git(committed.cwd, "add", `${name}.txt`);
      git(committed.cwd, "commit", "-m", `Add ${name}`);
    }
    const discarded = await runningChild(
      await delegate("delegate-discard", "Leave uncommitted"),
    );
    await writeFile(join(discarded.cwd, "draft.txt"), "draft\n");

    await openBoardFromStart(page);
    const diff = (child: string) =>
      row(child).locator('[data-iori-action="board-agent-diff"]');
    const gitView = page.locator('[data-iori-view="git"]');
    const branch = git(committed.cwd, "branch", "--show-current").trim();
    await expect(diff(committed.child)).toContainText("2 files");
    // The header adds up both worktrees, so it has no single diff to open.
    const total = board.locator("header").getByText("· 3 files");
    await expect(total).toBeVisible();
    await expect(
      board.locator("header").getByRole("button", { name: /files/ }),
    ).toHaveCount(0);
    await diff(committed.child).click();
    await expect(
      gitView.locator('[data-iori-part="git-list-header"]'),
    ).toContainText(branch);
    await expect(
      gitView.locator('[data-iori-action="git-scope-branch"]'),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      gitView.getByText("first change", { exact: true }),
    ).toBeVisible();
    await expect(
      gitView.getByText("second change", { exact: true }),
    ).toBeVisible();

    await boardTab.click();
    for (const [id, command] of [
      ["finish-commits", ["finish", committed.child, "--decision", "accept"]],
      [
        "finish-discard",
        ["finish", discarded.child, "--decision", "reject", "--discard"],
      ],
    ] as const)
      await app.input(
        parentId,
        JSON.stringify({
          id,
          command: [...command, "--reason", "Checked", "--worktree", "remove"],
        }) + "\r",
      );
    const finished = board.locator('[data-iori-action="board-finished"]');
    await expect(finished).toHaveText("2 Finished");
    await finished.click();
    await expect(diff(committed.child)).toContainText("2 files");
    const record = row(discarded.child).getByText("1 file");
    await expect(record).toBeVisible();
    await expect(diff(discarded.child)).toHaveCount(0);
    await record.click();
    await expect(taskHistory(page)).toBeHidden();

    await diff(committed.child).click();
    await expect(
      gitView.locator('[data-iori-part="commit-range"]'),
    ).toBeVisible();
    await expect(
      gitView.locator('[data-iori-action="git-commit-file-select"]'),
    ).toHaveCount(2);
    await expect(
      gitView.getByText("first change", { exact: true }),
    ).toBeVisible();
    await expect(
      gitView.getByText("second change", { exact: true }),
    ).toBeVisible();

    await boardTab.click();
    await page.setViewportSize({ width: 390, height: 844 });
    await finished.click();
    await expect(diff(committed.child)).toBeVisible();
    await expect(record).toBeVisible();
  },
);

test(
  "Boardの見出しの変更量は、親と同じworktreeの変更で比較先のブランチがなければ作業ツリーの変更を開き、狭い幅で別のタブから戻ってもスクロール位置を保つ",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await createTeam(app, { name: "Board total team" });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Board total team");
    const parentId = await terminalId(visibleTerminal(page));
    await app.terminalText(parentId, "ACTOR_PROMPT:");
    const children: string[] = [];
    for (const title of ["First task", "Second task", "Third task"]) {
      const { data } = await actorCommand(app, parentId, title[0]!, [
        "delegate",
        "--role",
        "Worker",
        "--difficulty",
        "medium",
        "--title",
        title,
        "--worktree",
        "parent",
        "--body",
        "Work on this task.",
      ]);
      children.push(data!.child!);
    }
    for (const child of children.slice(1))
      await actorCommand(app, parentId, `stop-${child}`, ["stop", child]);
    for (let task = 1; task <= 8; task++)
      await actorCommand(app, parentId, `add-${task}`, [
        "plan",
        "add",
        "--title",
        `Plan task ${task}`,
      ]);
    await writeFile(join(app.folder, "draft.txt"), "draft change\n");
    await actorCommand(app, parentId, "goal", [
      "plan",
      "goal",
      "--body",
      Array.from({ length: 12 }, (_, i) => `Goal line ${i + 1}`).join("\n"),
    ]);

    await openBoardFromStart(page);
    const board = page.locator('[data-iori-view="board"]');
    await board.locator("header").getByRole("button", { name: /file/ }).click();
    const gitView = page.locator('[data-iori-view="git"]');
    await expect(
      gitView.locator('[data-iori-action="git-scope-working"]'),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      gitView.getByText("draft change", { exact: true }),
    ).toBeVisible();

    await page.setViewportSize({ width: 390, height: 500 });
    const views = page.getByRole("navigation", { name: "Workspace" });
    await views.getByRole("button", { name: "Board" }).click();
    await board.locator('[data-iori-action="board-finished"]').click();
    await expect(
      board
        .locator("[data-iori-board-agent]")
        .filter({ hasText: "Third task" }),
    ).toBeVisible();
    const last = board.locator('[data-iori-plan-task="4"]');
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expect(board.locator("header")).not.toBeInViewport();
    const place = await last.boundingBox();
    await views.getByRole("button", { name: "Files" }).click();
    await expect(board).toBeHidden();
    await views.getByRole("button", { name: "Board" }).click();
    await expect(last).toBeInViewport();
    expect(await last.boundingBox()).toEqual(place);
  },
);
