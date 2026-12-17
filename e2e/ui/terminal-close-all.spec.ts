import type { Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { basename } from "node:path";
import { createTeam, launch } from "./fixtures/journeys.ts";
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
    await sendLine(
      visibleTerminal(page),
      `node -e "console.log('COMMAND_' + 'READY'); process.stdin.resume()"`,
    );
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
