import { createTeam } from "./fixtures/journeys.ts";
import {
  test,
  expect,
  openFolder,
  visibleTerminal,
  terminalId,
  sendLine,
} from "./fixtures/test.ts";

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
      ["add-notes", "add", "--title", "Write the release notes", "--first"],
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
