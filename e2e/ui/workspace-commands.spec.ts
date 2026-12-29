import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  test,
  expect,
  openFolder,
  visibleTerminal,
  terminalId,
  sendLine,
} from "./fixtures/test.ts";
import { git, repository } from "./support/reading.ts";

function commandScript() {
  return `'${process.execPath}' -e "process.stdin.setEncoding('utf8'); console.log('CMD_READY:' + process.env.IORI_PORT); process.stdin.on('data', (d) => { if (d.includes('ok')) { console.log('CMD_OK'); process.exit(0); } if (d.includes('fail')) { console.log('CMD_FAIL'); process.exit(2); } });"`;
}

function failRemoveCommandScript() {
  return `'${process.execPath}' -e "console.error('REMOVE_COMMAND_ERR'); process.exit(1)"`;
}

test(
  "ワークスペースコマンドを設定して開始タブとステータスバーから起動・停止・再実行でき、割当ポート範囲を表示する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.open(page);
    await openFolder(page, app);

    await page
      .locator("[data-iori-workspace-path]")
      .first()
      .click({ button: "right" });
    await page.locator('[data-iori-action="workspace-settings"]').click();

    const commandsSettings = page.locator(
      '[data-iori-view="workspace-commands-settings"]',
    );
    await expect(commandsSettings).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Commands", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Git", exact: true }),
    ).toBeVisible();
    await expect(
      commandsSettings.locator('[data-iori-state="workspace-commands-empty"]'),
    ).toBeVisible();

    await commandsSettings
      .locator('[data-iori-action="workspace-command-add"]')
      .click();
    await commandsSettings
      .locator('[data-iori-field="workspace-command-name"]')
      .fill("Dev server");
    await commandsSettings
      .locator('[data-iori-field="workspace-command-value"]')
      .fill(commandScript());
    await commandsSettings
      .locator("section")
      .first()
      .getByRole("button", { name: "Save", exact: true })
      .click();
    await expect(
      commandsSettings
        .locator("section")
        .first()
        .getByText("Settings saved", { exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Close", exact: true }).click();

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    const start = page.locator('[data-iori-view="workspace-start"]');
    await expect(start).toBeVisible();
    await expect(start.locator('[data-iori-action="add-cli"]')).toBeVisible();
    await expect(
      start.locator('[data-iori-action="edit-workspace-commands"]'),
    ).toBeVisible();

    await start
      .getByRole("button", { name: "Dev server", exact: true })
      .click();

    const commandTab = page
      .locator("[data-iori-tab-command]")
      .filter({ hasText: "Dev server" });
    await expect(commandTab).toBeVisible();
    await expect(
      commandTab.getByRole("img", { name: "Running", exact: true }),
    ).toBeVisible();

    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, "CMD_READY:");

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await expect(
      start.locator('[data-iori-action="workspace-command-restart"]'),
    ).toBeVisible();
    await expect(
      start.locator('[data-iori-action="workspace-command-stop"]'),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(start).toHaveCount(0);

    await sendLine(terminal, "ok");
    const exitBar = page.locator('[data-iori-state="command-exited"]');
    await expect(exitBar).toBeVisible();
    await expect(exitBar).toContainText("The command has exited (exit code 0)");
    await expect(
      commandTab.getByRole("img", { name: "Done", exact: true }),
    ).toBeVisible();

    await exitBar.locator('[data-iori-action="command-rerun"]').click();
    await expect(exitBar).toHaveCount(0);
    await expect(
      commandTab.getByRole("img", { name: "Running", exact: true }),
    ).toBeVisible();
    await app.terminalText(id, "CMD_READY:");

    await sendLine(terminal, "fail");
    await expect(exitBar).toBeVisible();
    await expect(exitBar).toContainText("The command failed (exit code 2)");
    await expect(
      commandTab.getByRole("img", { name: "Failed", exact: true }),
    ).toBeVisible();

    const statusTrigger = page.locator(
      '[data-iori-action="workspace-commands-popover"]',
    );
    await expect(statusTrigger).toBeVisible();
    await statusTrigger.click();
    const statusPopover = page.locator(
      '[data-iori-view="workspace-commands-popover"]',
    );
    await expect(statusPopover).toBeVisible();
    await expect(
      statusPopover.locator('[data-iori-action="copy-iori-port"]'),
    ).toContainText(/IORI_PORT:\s+\d+–\d+/u);

    const statusCommandButton = statusPopover
      .locator("[data-iori-command-row]")
      .getByRole("button")
      .first();
    await statusCommandButton.click();
    await expect(exitBar).toHaveCount(0);
    await expect(
      commandTab.getByRole("img", { name: "Running", exact: true }),
    ).toBeVisible();
    await app.terminalText(id, "CMD_READY:");

    await expect(statusTrigger).toContainText("Commands (1)");
    await statusTrigger.click();
    await expect(statusPopover).toBeVisible();
    await statusPopover
      .locator('[data-iori-action="workspace-command-stop"]')
      .click();
    await page.keyboard.press("Escape");
    await expect(exitBar).toBeVisible();
    await expect(exitBar).toContainText("Command stopped");
    await expect(
      commandTab.getByRole("img", { name: "Stopped", exact: true }),
    ).toBeVisible();
    await exitBar.locator('[data-iori-action="command-close"]').click();
    await expect(page.locator("[data-iori-tab-command]")).toHaveCount(0);

    const portsTrigger = page.getByRole("button", {
      name: /^(?:Ports|Forwarded ports)/u,
    });
    await expect(portsTrigger).toBeVisible();
    await portsTrigger.click();
    const allocation = page.locator('[data-iori-port-allocation="true"]');
    await expect(allocation).toBeVisible();
    await expect(allocation).toContainText(
      /allocation:\s+\d+–\d+\s+\(IORI_PORT\)/u,
    );
    await expect(
      allocation.locator('[data-iori-action="copy-iori-port"]'),
    ).toBeVisible();
  },
);

test(
  "worktree削除前のコマンドが失敗したときはトーストで知らせ、再試行ダイアログでチェックを外して削除できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const parent = mkdtempSync(join(tmpdir(), "iori-wt-cmd-"));
    const worktreeDir = join(parent, "feat-rm");
    await repository(app.folder);
    git(app.folder, "worktree", "add", "-b", "feat-rm", worktreeDir);

    try {
      await app.open(page);
      await openFolder(page, app);
      await expect(page.getByText("feat-rm", { exact: true })).toBeVisible();

      await page
        .locator("[data-iori-workspace-path]")
        .first()
        .click({ button: "right" });
      await page.locator('[data-iori-action="workspace-settings"]').click();

      const commandsSettings = page.locator(
        '[data-iori-view="workspace-commands-settings"]',
      );
      await expect(commandsSettings).toBeVisible();
      await commandsSettings
        .locator('[data-iori-field="workspace-remove-command"]')
        .fill(failRemoveCommandScript());
      const saveRemove = commandsSettings.locator(
        '[data-iori-action="save-workspace-remove-command"]',
      );
      await saveRemove.click();
      await expect(saveRemove).toBeDisabled();
      await expect(
        commandsSettings.getByText("Settings saved", { exact: true }).first(),
      ).toBeVisible();
      await page.getByRole("button", { name: "Close", exact: true }).click();

      const featRow = page
        .locator("[data-iori-worktree-path]")
        .filter({ hasText: "feat-rm" })
        .first();
      await featRow.click({ button: "right" });
      await page.locator('[data-iori-action="worktree-delete"]').click();

      const removalDialog = page.locator('[data-iori-view="worktree-removal"]');
      await expect(removalDialog).toBeVisible();
      const checkbox = removalDialog.locator(
        '[data-iori-action="worktree-removal-run-command"]',
      );
      await expect(checkbox).toBeChecked();
      await expect(
        removalDialog.locator("[data-iori-removal-command] code"),
      ).toContainText("REMOVE_COMMAND_ERR");

      await removalDialog
        .locator('[data-iori-action="worktree-removal-confirm"]')
        .click();
      await expect(removalDialog).toHaveCount(0);

      const toast = page.locator('[data-iori-removal-failure="true"]');
      await expect(toast).toBeVisible();
      await expect(toast).toContainText('Could not delete worktree "feat-rm"');
      await expect(toast).toContainText(
        "The command before deletion failed (exit code 1).",
      );
      await toast.getByRole("button", { name: "Details", exact: true }).click();
      await expect(toast).toContainText("REMOVE_COMMAND_ERR");

      await toast.getByRole("button", { name: "Retry…", exact: true }).click();
      await expect(removalDialog).toBeVisible();
      await expect(removalDialog.getByRole("alert")).toHaveCount(0);
      await expect(checkbox).toBeChecked();

      await checkbox.uncheck();
      await expect(checkbox).not.toBeChecked();
      await removalDialog
        .locator('[data-iori-action="worktree-removal-confirm"]')
        .click();
      await expect(page.getByText("feat-rm", { exact: true })).toHaveCount(0);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  },
);

test(
  "モバイルでもコマンドを実行して終了バーから再実行・閉じるを操作できる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.open(page);
    await openFolder(page, app, true);

    await expect(
      page.locator('[data-iori-action="workspace-commands-popover"]'),
    ).toHaveCount(0);

    await app.request("workspace.commands.set", {
      path: app.folder,
      commands: [{ id: "dev", name: "Dev server", command: commandScript() }],
    });

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    const picker = page.getByRole("dialog");
    await expect(picker).toBeVisible();
    const search = picker.getByRole("textbox", { name: "Search" });
    await expect(search).not.toBeFocused();
    await search.fill("dev");
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await picker
      .getByRole("button", { name: "Dev server", exact: true })
      .click();

    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, "CMD_READY:");

    await sendLine(terminal, "ok");
    const exitBar = page.locator('[data-iori-state="command-exited"]');
    await expect(exitBar).toBeVisible();
    await expect(exitBar).toContainText("The command has exited (exit code 0)");
    await exitBar.locator('[data-iori-action="command-close"]').click();
    await expect(exitBar).toHaveCount(0);
  },
);
