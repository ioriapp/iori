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
  "親を閉じた後もRecordsでCLI名・差し戻し・受け入れと最後の画面を見返す",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { clis } = await app.request("cli.list", {});
    const definition = clis.find((cli) => cli.id === app.cliId)!.definition!;
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        ...JSON.parse(definition),
        name: "Review CLI",
      }),
    });
    await createTeam(app, { name: "Records team" });
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Records team", exact: true })
      .click();
    const parent = await terminalId(visibleTerminal(page));
    await app.terminalText(parent, "ACTOR_PROMPT:");
    const command = async (terminal: string, id: string, args: string[]) => {
      await app.input(terminal, JSON.stringify({ id, command: args }) + "\r");
      await app.terminalText(
        terminal,
        new RegExp(`ACTOR_RESULT:${id}:.*"ok":true`),
      );
    };
    await command(parent, "delegate", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Review work",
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
    const row = page
      .locator("[data-iori-child-id]")
      .filter({ hasText: "Review work" });
    await expect(row).toBeVisible();
    const childId = (await row.getAttribute("data-iori-child-id"))!;
    await row.getByRole("button").first().click();
    const child = await terminalId(visibleTerminal(page));
    await app.terminalText(child, "ACTOR_PROMPT:");
    await command(child, "report", ["report", "--body", "First report"]);
    await page.locator(`[data-iori-terminal-row="${parent}"]`).click();
    await command(parent, "revise", [
      "send",
      childId,
      "--kind",
      "revise",
      "--body",
      "Check again",
    ]);
    await row.getByRole("button").first().click();
    await app.terminalText(child, /(?:ACTOR_PROMPT:[\s\S]*?){2}/);
    await command(child, "report-again", ["report", "--body", "Checked again"]);
    await page.locator(`[data-iori-terminal-row="${parent}"]`).click();
    await command(parent, "accept", [
      "finish",
      childId,
      "--decision",
      "accept",
      "--reason",
      "Verified",
      "--worktree",
      "keep",
    ]);
    await app.request("terminal.close", { terminalId: parent, confirm: true });
    await expect(
      page.locator(`[data-iori-terminal-row="${parent}"]`),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Records", exact: true }).click();
    const candidate = page
      .getByRole("table", { name: "Worker", exact: true })
      .getByRole("button", { name: /Review CLI/ });
    await candidate.click();
    const task = page.getByRole("button", { name: /Review work/ });
    await expect(task).toContainText("Accepted");
    await task.click();
    const history = taskHistory(page);
    const messages = history
      .getByRole("navigation", { name: "Message list" })
      .getByRole("button");
    await expect(messages).toHaveText([
      /Delegated.*Do the work\./,
      /Report.*First report/,
      /Revise.*Check again/,
      /Report.*Checked again/,
      /Accepted.*Verified/,
    ]);
    const body = history.locator('[data-iori-part="issue-markdown"]');
    await expect(body).toHaveText("Do the work.");
    await messages.filter({ hasText: "Check again" }).click();
    await expect(body).toHaveText("Check again");
    await history.getByRole("button", { name: "Next" }).click();
    await expect(body).toHaveText("Checked again");
    await history.getByRole("button", { name: "Next" }).click();
    await expect(body).toHaveText("Verified");
    await expect(
      history.getByRole("button", { name: "Open orchestrator conversation" }),
    ).toHaveCount(0);
    await history
      .getByRole("button", {
        name: "Open Worker’s Terminal (read-only)",
        exact: true,
      })
      .click();
    const screen = page.getByRole("dialog", {
      name: "Final screen · Read-only",
    });
    await expect(
      screen.locator('[data-iori-part="terminal-screen"]'),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(screen).toBeHidden();
    await page.getByRole("button", { name: "Back · Records" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(task).toBeHidden();
    await candidate.click();
    await expect(task).toBeVisible();
    const back = page.getByRole("button", { name: /^Back( · Records)?$/ });
    await expect(back).toHaveCount(1);
    await back.click();
    await expect(task).toBeHidden();
    await expect(candidate).toBeFocused();
  },
);
