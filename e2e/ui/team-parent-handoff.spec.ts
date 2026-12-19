import type { Page } from "@playwright/test";
import { createTeam, launch, sidebar } from "./fixtures/journeys.ts";
import {
  test,
  expect,
  openFolder,
  terminalId,
  visibleTerminal,
} from "./fixtures/test.ts";

const team = "Handoff team";

async function openHandoff(page: Page) {
  await page
    .getByRole("button", { name: /^Terminal actions / })
    .first()
    .click();
  await page
    .getByRole("menuitem", { name: "Hand off to a new session…" })
    .click();
  return page.getByRole("dialog", {
    name: "Hand off the orchestrator’s work to a new session?",
  });
}

test(
  "親を引き継いでもサイドバーとタブの位置、子とBoardのPlanを保ち、前の画面を閲覧できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: team });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, team);
    const terminal = visibleTerminal(page);
    const previous = await terminalId(terminal);
    await app.terminalText(previous, "ACTOR_PROMPT:");
    const command = async (id: string, command: string[]) => {
      await app.input(previous, JSON.stringify({ id, command }) + "\r");
      await app.terminalText(
        previous,
        new RegExp(`ACTOR_RESULT:${id}:.*"ok":true`),
      );
    };
    await command("plan", ["plan", "add", "--title", "Prepare release"]);
    await command("delegate", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Check package",
      "--worktree",
      "parent",
      "--body",
      "Verify the files.",
    ]);
    const child = page
      .locator("[data-iori-child-id]")
      .filter({ hasText: "Check package" });
    await expect(child).toBeVisible();
    await launch(page, "Bash");
    const rows = page.locator("[data-iori-terminal-row]");
    await expect(rows).toContainText([team, "Bash"]);
    await rows.filter({ hasText: team }).click();
    const tabs = page
      .getByRole("tablist", { name: "Open tabs" })
      .getByRole("tab");
    const order = await Promise.all(
      (await tabs.all()).map(
        async (tab) => (await tab.getAttribute("aria-label"))!,
      ),
    );
    const dialog = await openHandoff(page);
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await dialog
      .getByRole("textbox", { name: "Note (optional)" })
      .fill("Check the signatures next.");
    await dialog.getByRole("button", { name: "Stop and hand off" }).click();
    await expect(dialog).toBeHidden();
    await expect(terminal).not.toHaveAttribute(
      "data-iori-terminal-id",
      previous,
    );
    const current = await terminalId(terminal);
    await app.terminalText(
      current,
      /ACTOR_HANDOFF:.*Check the signatures next\./,
    );
    await expect(rows).toContainText([team, "Bash"]);
    await expect(tabs).toHaveCount(order.length);
    await expect(tabs).toContainText(order);
    await expect(child).toBeVisible();

    await page
      .getByRole("button", { name: /^Terminal actions / })
      .first()
      .click();
    await page
      .getByRole("menuitem", {
        name: "Open the previous session’s final screen",
      })
      .click();
    const screen = page.getByRole("dialog", {
      name: "Previous session’s final screen · Read-only",
    });
    await expect(screen.locator('[data-iori-view="terminal"]')).toHaveAttribute(
      "data-iori-terminal-id",
      previous,
    );
    await expect(screen.getByRole("textbox")).not.toBeEditable();
    await screen
      .getByRole("button", { name: "Close", exact: true })
      .first()
      .click();
    await expect(screen).toBeHidden();
    await expect(terminal).toHaveAttribute("data-iori-terminal-id", current);
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    await expect(
      page.getByRole("button", { name: /Prepare release/ }),
    ).toBeVisible();
  },
);

test(
  "スマホの一覧から実行設定を開閉し、親を新しいセッションに引き継ぐ",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: team });
    await app.open(page);
    await openFolder(page, app, true);
    await page.getByRole("button", { name: "New tab", exact: true }).tap();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: team, exact: true })
      .tap();
    const terminal = visibleTerminal(page);
    const previous = await terminalId(terminal);
    await app.terminalText(previous, "ACTOR_PROMPT:");
    await sidebar(page, true);
    const dialog = await openHandoff(page);
    const settings = dialog.getByRole("button", { name: "Execution settings" });
    await expect(settings).toHaveAttribute("aria-expanded", "false");
    await settings.tap();
    const options = dialog.getByText("Changes apply only to the new session.");
    await expect(options).toBeVisible();
    await settings.tap();
    await expect(options).toBeHidden();
    await dialog.getByRole("button", { name: "Stop and hand off" }).tap();
    await expect(dialog).toBeHidden();
    const parent = page
      .locator('[data-iori-view="mobile-list"]')
      .getByRole("button", { name: /Handoff team/ })
      .filter({ hasText: team });
    await expect(parent).not.toHaveAttribute(
      "data-iori-terminal-row",
      previous,
    );
    await parent.tap();
    await expect(terminal).not.toHaveAttribute(
      "data-iori-terminal-id",
      previous,
    );
    await app.terminalText(await terminalId(terminal), "ACTOR_PROMPT:");
  },
);
