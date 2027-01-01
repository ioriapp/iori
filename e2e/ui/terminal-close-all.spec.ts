import type { Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { basename } from "node:path";
import { createTeam, launch, sidebar } from "./fixtures/journeys.ts";
import {
  expect,
  openFolder,
  sendLine,
  terminalId,
  test,
  visibleTerminal,
  type App,
} from "./fixtures/test.ts";
import { git, repository } from "./support/reading.ts";

const runningCommand = `node -e "console.log('COMMAND_' + 'READY'); process.stdin.resume()"`;

function closeAllItem(page: Page) {
  return page.getByRole("menuitem", {
    name: "Close all terminals…",
    exact: true,
  });
}

function closeDialog(page: Page, name: string) {
  return page.getByRole("dialog", {
    name: `Close terminals in ${name}?`,
    exact: true,
  });
}

async function shell(page: Page, app: App, cwd: string) {
  const { terminal } = await app.request("terminal.create", {
    cwd,
    shell: "bash",
  });
  const row = page.locator(`[data-iori-terminal-row="${terminal.id}"]`);
  await expect(row).toBeVisible();
  return { row, id: terminal.id };
}

test(
  "同名のBashを番号で選び、再確認後も選択を外したTerminalと新しいTerminalを残す",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.open(page);
    await openFolder(page, app);
    const row = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const tab = (name: string) => page.getByRole("tab", { name, exact: true });
    const expectShell = async (name: string) => {
      await expect(row(name)).toBeVisible();
      await expect(tab(name)).toHaveText(name, { useInnerText: true });
    };
    await launch(page, "Bash");
    await expectShell("Bash");
    await launch(page, "Bash");
    await expectShell("Bash #2");
    await launch(page, "Bash");
    for (const name of ["Bash #1", "Bash #2", "Bash #3"])
      await expectShell(name);

    const terminal = visibleTerminal(page);
    await tab("Bash #2").click();
    await sendLine(terminal, "printf 'KEEP_PC_%s\\n' 2");
    await app.terminalText(await terminalId(terminal), "KEEP_PC_2");
    await tab("Bash #1").click();
    const first = await terminalId(terminal);
    await page
      .getByRole("button", { name: "main", exact: true })
      .click({ button: "right" });
    await closeAllItem(page).click();
    const dialog = closeDialog(page, "main");
    const kept = dialog.getByRole("checkbox", { name: /^Bash #2\b/ });
    await expect(kept).toBeChecked();
    await kept.uncheck();

    await app.input(first, `${runningCommand}\r`);
    await app.terminalText(first, "COMMAND_READY");
    await app.request("terminal.create", { cwd: app.folder, shell: "bash" });
    const close = dialog.getByRole("button", {
      name: "Close 2 terminals",
      exact: true,
    });
    await close.click();
    await expect(
      dialog.getByText(
        "New work started while confirming. Review the list and confirm again.",
      ),
    ).toBeVisible();
    await expect(close).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: "Cancel", exact: true }),
    ).toBeFocused();
    await expect(
      dialog.getByRole("checkbox", { name: /^Bash #1 Running node/ }),
    ).toBeChecked();
    await expect(kept).toBeChecked({ checked: false });
    await expect(
      dialog.getByRole("checkbox", { name: /^Bash #3\b/ }),
    ).toBeChecked();
    await expect(
      dialog.getByRole("checkbox", { name: /^Bash #4\b/ }),
    ).toHaveCount(0);

    await expect(close).toBeEnabled();
    await close.click();
    await expect(dialog).toBeHidden();
    for (const name of ["Bash #1", "Bash #3"]) {
      await expect(row(name)).toHaveCount(0);
      await expect(tab(name)).toHaveCount(0);
    }
    await expectShell("Bash #2");
    await expect(row("Bash #4")).toBeVisible();
    await row("Bash #2").click();
    await sendLine(terminal, "printf 'CONTINUED_%s\\n' PC");
    const output = await app.terminalText(
      await terminalId(terminal),
      "CONTINUED_PC",
    );
    expect(output).toContain("KEEP_PC_2");

    await row("Bash #4").click({ button: "right" });
    await page
      .getByRole("menuitem", { name: "Close terminal Bash #4", exact: true })
      .click();
    await expectShell("Bash");
  },
);

test(
  "スマホで同名のBashを番号で切り替え、一括終了から外したTerminalの出力を残す",
  { tag: ["@phone", "@mobile"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.open(page);
    await openFolder(page, app, true);
    await launch(page, "Bash");
    await launch(page, "Bash");
    const header = page.locator('[data-iori-part="mobile-location"]');
    const switcher = header.getByRole("button", { name: "Switch terminals" });
    await switcher.tap();
    const second = page.getByRole("menuitem", { name: /^Bash #2\b/ });
    await expect(second).toBeVisible();
    await page.getByRole("menuitem", { name: /^Bash #1\b/ }).tap();
    await expect(header).toContainText("Bash #1", { useInnerText: true });
    const terminal = visibleTerminal(page);
    await sendLine(terminal, "printf 'KEEP_MOBILE_%s\\n' 1");
    await app.terminalText(await terminalId(terminal), "KEEP_MOBILE_1");
    await switcher.tap();
    await second.tap();
    await expect(header).toContainText("Bash #2", { useInnerText: true });

    await sidebar(page, true);
    const list = page.locator('[data-iori-view="mobile-list"]');
    await list.getByRole("button", { name: "main Menu", exact: true }).tap();
    await closeAllItem(page).tap();
    const dialog = closeDialog(page, "main");
    await dialog.getByRole("checkbox", { name: /^Bash #1\b/ }).tap();
    await expect(
      dialog.getByRole("checkbox", { name: /^Bash #2\b/ }),
    ).toBeChecked();
    await dialog
      .getByRole("button", { name: "Close 1 terminal", exact: true })
      .tap();
    await expect(dialog).toBeHidden();
    const remaining = list.getByRole("button", { name: /^Bash\b/ });
    await expect(remaining).toHaveText(["Bash"], { useInnerText: true });
    await remaining.tap();
    await app.terminalText(await terminalId(terminal), "KEEP_MOBILE_1");
  },
);

test(
  "リポジトリで閉じるTerminalを選択し、選択を外したTerminalとアーカイブ済みは残す",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const feature = `${app.folder}-feature`;
    const archived = `${app.folder}-archived`;
    git(app.folder, "worktree", "add", "-b", "feature", feature);
    git(app.folder, "worktree", "add", "-b", "archived-work", archived);
    await app.open(page);
    await openFolder(page, app);
    const mainShell = await shell(page, app, app.folder);
    const featureShell = await shell(page, app, feature);
    const kept = await shell(page, app, archived);
    const archivedBranch = page.getByRole("button", {
      name: "archived-work",
      exact: true,
    });
    await archivedBranch.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
    const archivedGroup = page.getByRole("button", { name: /^Archived/ });
    await expect(archivedGroup).toBeVisible();

    const repo = page.getByRole("button", {
      name: basename(app.folder),
      exact: true,
    });
    await repo.click({ button: "right" });
    await closeAllItem(page).click();
    const dialog = closeDialog(page, basename(app.folder));
    const main = dialog.getByRole("checkbox", {
      name: /main · Started \d\d:\d\d/,
    });
    const featureItem = dialog.getByRole("checkbox", {
      name: /feature · Started \d\d:\d\d/,
    });
    await expect(main).toBeChecked();
    await expect(featureItem).toBeChecked();
    await featureItem.uncheck();
    await dialog
      .getByRole("button", { name: "Close 1 terminal", exact: true })
      .click();
    await expect(mainShell.row).toHaveCount(0);
    await expect(featureShell.row).toBeVisible();

    await repo.click({ button: "right" });
    await closeAllItem(page).click();
    await dialog
      .getByRole("button", { name: "Close 1 terminal", exact: true })
      .click();
    await expect(featureShell.row).toHaveCount(0);
    await repo.click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(closeAllItem(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await archivedGroup.click();
    await archivedBranch.click();
    await expect(kept.row).toBeVisible();
  },
);

test(
  "Gitでないフォルダーでは対象がある時だけメニューから配下のTerminalを閉じられる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const other = `${app.folder}-other`;
    await mkdir(other);
    await app.request("folders.open", { path: app.folder });
    await app.request("folders.open", { path: other });
    await app.open(page);
    const folder = page.getByRole("button", {
      name: basename(app.folder),
      exact: true,
    });
    await folder.click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(closeAllItem(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    const first = await shell(page, app, app.folder);
    const second = await shell(page, app, app.folder);
    const kept = await shell(page, app, other);
    await folder.click({ button: "right" });
    await closeAllItem(page).click();
    await closeDialog(page, basename(app.folder))
      .getByRole("button", { name: "Close 2 terminals", exact: true })
      .click();
    await expect(first.row).toHaveCount(0);
    await expect(second.row).toHaveCount(0);
    await expect(kept.row).toBeVisible();
  },
);

test(
  "worktreeの実行中コマンドを確認し、キャンセルで残して確定で閉じる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const feature = `${app.folder}-feature`;
    git(app.folder, "worktree", "add", "-b", "feature", feature);
    await app.open(page);
    await openFolder(page, app);
    const busy = await shell(page, app, feature);
    await busy.row.click();
    await sendLine(visibleTerminal(page), runningCommand);
    await app.terminalText(busy.id, "COMMAND_READY");
    const branch = page.getByRole("button", { name: "feature", exact: true });
    await branch.click({ button: "right" });
    await closeAllItem(page).click();
    const dialog = closeDialog(page, "feature");
    const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
    await expect(cancel).toBeFocused();
    await expect(dialog.getByText(/Running node/)).toBeVisible();
    await cancel.click();
    await expect(dialog).toBeHidden();
    await expect(busy.row).toBeVisible();
    await branch.click({ button: "right" });
    await closeAllItem(page).click();
    await dialog
      .getByRole("button", { name: "Close 1 terminal", exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await expect(busy.row).toHaveCount(0);
  },
);

test(
  "計画の目標とチーム名をサイドバーと一括終了の確認画面に表示し、再開できないことを案内する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const team = "Release team";
    const goal = "Review the release";
    await createTeam(app, { name: team });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, team);
    const terminal = visibleTerminal(page);
    const parentId = await terminalId(terminal);
    await app.terminalText(parentId, "ACTOR_PROMPT:");
    await sendLine(
      terminal,
      JSON.stringify({ id: "goal", command: ["plan", "goal", "--body", goal] }),
    );
    const row = page.locator(`[data-iori-terminal-row="${parentId}"]`);
    await expect(row.locator(".nav-session-title")).toHaveText(goal);
    await expect(row.locator(".nav-session-detail")).toContainText(team);

    await page
      .getByRole("button", { name: "main", exact: true })
      .click({ button: "right" });
    await closeAllItem(page).click();
    const dialog = closeDialog(page, "main");
    await expect(dialog.getByText(goal, { exact: true })).toBeVisible();
    await expect(
      dialog.getByText(/Release team · main · Started \d\d:\d\d/),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        "Closing the orchestrator stops all unfinished child agents, including idle ones. You can't resume this team conversation. Work files and records are kept.",
      ),
    ).toBeVisible();
  },
);

test(
  "親を個別に閉じる前に子を確認し、キャンセルで残して確定で閉じる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: "Delivery team" });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Delivery team");
    const parent = await terminalId(visibleTerminal(page));
    await app.terminalText(parent, "ACTOR_PROMPT:");
    await app.input(
      parent,
      JSON.stringify({
        id: "delegate",
        command: [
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
        ],
      }) + "\r",
    );
    await page
      .getByRole("button", { name: "Expand Board", exact: true })
      .click();
    const child = page
      .locator("[data-iori-child-id]")
      .filter({ hasText: "Check package" });
    await child.getByRole("button").first().click();
    await app.terminalText(
      await terminalId(visibleTerminal(page)),
      "ACTOR_PROMPT:",
    );
    const row = page.locator(`[data-iori-terminal-row="${parent}"]`);
    const close = async () => {
      await row.click({ button: "right" });
      await page.getByRole("menuitem", { name: /^Close terminal/ }).click();
    };
    await close();
    const dialog = page.getByRole("dialog", { name: "Close terminal" });
    await expect(dialog).toContainText("Check package");
    await expect(dialog).toContainText("Work files and records are kept.");
    await expect(dialog).not.toContainText(
      "Closing this terminal will stop its process and remove its saved screen.",
    );
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(child).toBeVisible();
    await close();
    await dialog.getByRole("button", { name: "Close terminal" }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveCount(0);
    await expect(child).toHaveCount(0);
  },
);

test(
  "一括で閉じる要求が失敗したら通知を表示し、Terminalを残す",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app);
    const kept = await shell(page, app, app.folder);
    await page
      .getByRole("button", { name: basename(app.folder), exact: true })
      .click({ button: "right" });
    await closeAllItem(page).click();
    const dialog = closeDialog(page, basename(app.folder));
    await expect(dialog).toBeVisible();
    await app.faults.fail("terminal.closeAll");
    await dialog
      .getByRole("button", { name: "Close 1 terminal", exact: true })
      .click();
    await expect(
      page.getByText("Could not close terminals. Try again.", { exact: true }),
    ).toBeVisible();
    await expect(kept.row).toBeVisible();
  },
);
