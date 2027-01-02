import { taskHistory } from "./fixtures/task-history.ts";
import { fileURLToPath } from "node:url";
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
  "チームで子へ委譲し報告後にタブを閉じても結果が残る",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: "Scripted team" });
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Scripted team", exact: true })
      .click();
    const parentId = await terminalId(visibleTerminal(page));
    await app.terminalText(parentId, "ACTOR_PROMPT:");
    await sendLine(
      visibleTerminal(page),
      JSON.stringify({
        id: "delegate",
        command: [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "UI result",
          "--worktree",
          "parent",
          "--body",
          "Report the result.",
        ],
      }),
    );
    const delegation = await app.terminalText(
      parentId,
      /ACTOR_RESULT:delegate:.*\r?\n/,
    );
    expect(delegation).toContain('"ok":true');
    const acceptedPrompts = (delegation.match(/ACTOR_PROMPT:/g) ?? []).length;
    const expandBoard = page.getByRole("button", {
      name: "Expand Board",
      exact: true,
    });
    await expect(expandBoard).toHaveAttribute("aria-expanded", "false");
    await expandBoard.click();
    const childRow = page
      .locator("[data-iori-child-id]")
      .filter({ hasText: "UI result" });
    await expect(childRow).toBeVisible();
    const childId = (await childRow.getAttribute("data-iori-child-id"))!;
    await childRow.click();
    const childTerminalId = await terminalId(visibleTerminal(page));
    await app.terminalText(childTerminalId, "ACTOR_PROMPT:");
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-board"]').click();
    const result = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "UI result" });
    const viewHistoryAndOpenChild = async () => {
      const trigger = result.getByTitle("Task history").first();
      await trigger.click();
      const history = taskHistory(page);
      await expect(
        history.locator('[data-iori-part="issue-markdown"]'),
      ).toHaveText("Report the result.");
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await result
        .getByRole("button", { name: "Open Worker’s Terminal", exact: true })
        .click();
      await expect(
        page.getByRole("tab", { name: "Worker · UI result", selected: true }),
      ).toBeVisible();
    };
    await expect(result).toContainText("Running");
    await expect(result).not.toContainText("Orchestrator:");
    await viewHistoryAndOpenChild();
    await sendLine(
      visibleTerminal(page),
      JSON.stringify({
        id: "report",
        command: ["report", "--body", "UI_REPORT_COMPLETE"],
      }),
    );
    await app.terminalText(childTerminalId, "ACTOR_RESULT:report:");
    await page.locator(`[data-iori-terminal-row="${parentId}"]`).click();
    await app.terminalText(
      parentId,
      new RegExp(`(?:ACTOR_PROMPT:[\\s\\S]*?){${acceptedPrompts + 1}}`),
    );
    await sendLine(
      visibleTerminal(page),
      JSON.stringify({ id: "read", command: ["read", childId] }),
    );
    await app.terminalText(parentId, "UI_REPORT_COMPLETE");
    await page.locator('[data-iori-tab-kind="board"]').click();
    await expect(result).toContainText("Reported");
    await expect(result).toContainText("Awaiting orchestrator decision");
    await page
      .getByRole("button", { name: "Worker · UI result Close", exact: true })
      .click();
    await expect(result).toContainText("Reported");
    await expect(childRow).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Worker · UI result", exact: true }),
    ).toHaveCount(0);
    await expect(result).toContainText("Awaiting orchestrator decision");
    await viewHistoryAndOpenChild();
    await app.terminalText(
      await terminalId(visibleTerminal(page)),
      "ACTOR_RESULT:report:",
    );
  },
);

test(
  "フックを送らない子へ委譲した直後も子の行が親の下に実行中のまま残る",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const script = fileURLToPath(
      new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
    );
    const noReadyCli = "scripted-no-ready";
    const saved = await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: noReadyCli,
        name: noReadyCli,
        command: {
          shell: `'${process.execPath}' '${script}' --no-ready`,
        },
      }),
    });
    expect(saved).toHaveProperty("cliId", noReadyCli);
    await createTeam(app, {
      name: "No hooks team",
      roles: [{ name: "Worker", candidate: { cli: noReadyCli } }],
    });
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "No hooks team", exact: true })
      .click();
    const parentId = await terminalId(visibleTerminal(page));
    await app.terminalText(parentId, "ACTOR_PROMPT:");
    await sendLine(
      visibleTerminal(page),
      JSON.stringify({
        id: "delegate",
        command: [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "No hooks child",
          "--worktree",
          "parent",
          "--body",
          "Work without hooks.",
        ],
      }),
    );
    const delegation = await app.terminalText(
      parentId,
      /ACTOR_RESULT:delegate:.*\r?\n/,
    );
    expect(delegation).toContain('"ok":true');
    const childRow = page
      .locator("[data-iori-child-id]")
      .filter({ hasText: "No hooks child" });
    await expect(childRow).toHaveCount(0);
    const expandBoard = page.getByRole("button", {
      name: "Expand Board",
      exact: true,
    });
    await expandBoard.click();
    await expect(expandBoard).toHaveCount(0);
    await expect(childRow).toBeVisible();
    await expect(childRow).toHaveAttribute("data-iori-child-state", "running");
    await expect(childRow).toContainText("Running");
    const parentItem = page
      .locator(`[data-iori-terminal-row="${parentId}"]`)
      .locator("xpath=ancestor::li[1]");
    const childInParent = parentItem
      .locator("[data-iori-child-id]")
      .filter({ hasText: "No hooks child" });
    await expect(childInParent).toBeVisible();
    await childRow.click();
    const childTerminalId = await terminalId(visibleTerminal(page));
    await app.terminalText(childTerminalId, "NO_READY_SCREEN");
    await app.terminalText(childTerminalId, "INITIAL_REQUEST_RECEIVED:");
    await expect(childRow).toBeVisible();
    await expect(childRow).toHaveAttribute("data-iori-child-state", "running");
    await expect(childRow).toContainText("Running");
  },
);
