import { taskHistory } from "./fixtures/task-history.ts";
import { createTeam } from "./fixtures/journeys.ts";
import {
  test,
  expect,
  openFolder,
  visibleTerminal,
  terminalId,
} from "./fixtures/test.ts";

test(
  "子と親を引き継いだ後のBoardで集約した担当と停止後の最後の画面を開ける",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, {
      name: "Handoff team",
      roles: [{ name: "Worker", reuse: false }],
    });
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Handoff team", exact: true })
      .click();
    const parent = await terminalId(visibleTerminal(page));
    await app.terminalText(parent, "ACTOR_PROMPT:");
    const command = async (id: string, args: string[]) => {
      await app.input(parent, JSON.stringify({ id, command: args }) + "\r");
      await app.terminalText(
        parent,
        new RegExp(`ACTOR_RESULT:${id}:.*"ok":true`),
      );
    };

    await command("delegate", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Handoff work",
      "--worktree",
      "parent",
      "--body",
      "Do the work.",
    ]);
    const expandBoard = page.getByRole("button", {
      name: "Expand Board",
      exact: true,
    });
    await expandBoard.click();
    const firstRow = page
      .locator("[data-iori-child-id]")
      .filter({ hasText: "Handoff work" });
    await expect(firstRow).toBeVisible();
    const firstChild = (await firstRow.getAttribute("data-iori-child-id"))!;
    await firstRow.getByRole("button").first().click();
    const firstTerminal = await terminalId(visibleTerminal(page));
    await app.terminalText(firstTerminal, "ACTOR_PROMPT:");
    await app.input(firstTerminal, "Initial review complete.\r");
    await app.terminalText(
      firstTerminal,
      'ACTOR_INPUT:"Initial review complete."',
    );

    // The role does not reuse a child, so a revision hands the task to a new child.
    await page.locator(`[data-iori-terminal-row="${parent}"]`).click();
    await command("revise", [
      "send",
      firstChild,
      "--kind",
      "revise",
      "--body",
      "Check again",
    ]);
    const nextRow = page.locator(
      `[data-iori-child-id]:not([data-iori-child-id="${firstChild}"])`,
    );
    await nextRow.getByRole("button").first().click();
    const nextTerminal = await terminalId(visibleTerminal(page));
    await expect(
      page.getByRole("tab", { name: /Worker · Handoff work/ }),
    ).toHaveCount(2);
    await app.terminalText(nextTerminal, "ACTOR_PROMPT:");
    await app.input(nextTerminal, "Second worker screen.\r");
    await app.terminalText(nextTerminal, 'ACTOR_INPUT:"Second worker screen."');

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-board"]').click();
    const handedOffRow = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Handoff work" });
    await expect(handedOffRow).toHaveCount(1);
    await expect(handedOffRow).toContainText("Revisions 1");
    const handedOff = handedOffRow.getByTitle("Task history").first();
    await handedOff.click();
    const history = taskHistory(page);
    const openParent = history.getByRole("button", {
      name: "Open orchestrator conversation",
    });
    await expect(openParent).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(handedOff).toBeFocused();
    await page.locator('[data-iori-action="board-menu"]').click();
    await page
      .getByRole("menuitem", { name: "Hand off to a new session…" })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Stop and hand off" }).click();
    await expect(dialog).toBeHidden();
    await handedOff.click();
    await openParent.click();
    await app.terminalText(
      await terminalId(visibleTerminal(page)),
      "ACTOR_HANDOFF:",
    );
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    await handedOff.click();
    await history
      .getByRole("button", {
        name: "Open Worker #2’s Terminal",
        exact: true,
      })
      .click();
    const liveTerminal = visibleTerminal(page);
    await expect(liveTerminal).toHaveAttribute(
      "data-iori-terminal-id",
      nextTerminal,
    );
    await expect(
      liveTerminal.getByText("Read-only", { exact: true }),
    ).toHaveCount(0);
    await expect(history).toBeHidden();
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    await handedOffRow
      .getByRole("button", { name: "Child actions Handoff work" })
      .click();
    await page.getByRole("menuitem", { name: "Stop child" }).click();
    await expect(handedOffRow).toContainText("Stopped");
    await handedOffRow
      .getByRole("button", {
        name: "Open Worker’s Terminal (read-only)",
        exact: true,
      })
      .click();
    const terminal = visibleTerminal(page);
    await expect(
      terminal.getByText("Read-only", { exact: true }),
    ).toBeVisible();
    await app.terminalText(
      await terminalId(terminal),
      'ACTOR_INPUT:"Second worker screen."',
    );
  },
);
