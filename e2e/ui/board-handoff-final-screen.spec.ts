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
  "引き継いだ後のBoardで引き継ぎ元の子の最後の画面を開く",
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
    const firstRow = page
      .locator("[data-iori-child-id]")
      .filter({ hasText: "Handoff work" });
    await expect(firstRow).toBeVisible();
    const firstChild = (await firstRow.getAttribute("data-iori-child-id"))!;
    await firstRow.getByRole("button").first().click();
    const firstTerminal = await terminalId(visibleTerminal(page));
    await app.terminalText(firstTerminal, "ACTOR_PROMPT:");
    const originalOutput = 'ACTOR_INPUT:"Initial review complete."';
    await app.input(firstTerminal, "Initial review complete.\r");
    await app.terminalText(firstTerminal, originalOutput);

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

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-board"]').click();
    await page.locator('[data-iori-action="board-finished"]').click();
    const stoppedRow = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Stopped" });
    const handedOff = stoppedRow.getByRole("button", {
      name: /Handoff work.*Stopped/,
    });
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
        name: "Open Worker #1’s Terminal (read-only)",
        exact: true,
      })
      .click();
    const expectOriginalScreen = async () => {
      const terminal = visibleTerminal(page);
      await expect(
        terminal.getByText("Read-only", { exact: true }),
      ).toBeVisible();
      await app.terminalText(await terminalId(terminal), originalOutput);
    };
    await expectOriginalScreen();
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    await stoppedRow
      .getByRole("button", {
        name: "Open Worker’s Terminal (read-only)",
        exact: true,
      })
      .click();
    await expectOriginalScreen();
    await expect(history).toBeHidden();
  },
);
