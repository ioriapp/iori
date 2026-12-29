import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  expect,
  openFolder,
  sendLine,
  terminalId,
  test,
  visibleTerminal,
} from "./fixtures/test.ts";
import { git, repository } from "./support/reading.ts";

test(
  "Quick OpenをTerminalやファイル編集中からCtrl+Shift+Kで開き、検索ジャンプとEscフォーカス復帰できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const featurePath = `${app.folder}-feature`;
    git(app.folder, "worktree", "add", "-b", "feature", featurePath);
    await writeFile(join(app.folder, "sample.txt"), "line one\nline two\n");
    await writeFile(join(app.folder, "quick.txt"), "Quick open body\n");
    git(app.folder, "add", ".");
    git(app.folder, "commit", "-m", "Add sample files");

    await app.open(page);
    await openFolder(page, app);

    await page.getByRole("button", { name: "Bash", exact: true }).click();
    const terminal = visibleTerminal(page);
    const termInput = terminal.getByRole("textbox");
    await expect(termInput).toBeFocused();

    await page.keyboard.press("Control+Shift+K");
    const quickOpenAll = page.locator('[data-iori-view="quick-open-all"]');
    await expect(quickOpenAll).toBeVisible();
    await expect(
      quickOpenAll.locator('[data-iori-field="quick-open-all-input"]'),
    ).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(quickOpenAll).toBeHidden();
    await expect(termInput).toBeFocused();

    await page.keyboard.press("Control+Shift+K");
    await expect(quickOpenAll).toBeVisible();
    await quickOpenAll
      .locator('[data-iori-field="quick-open-all-input"]')
      .fill("project feature");
    await quickOpenAll
      .getByRole("option", { name: /feature/ })
      .first()
      .click();
    await expect(quickOpenAll).toBeHidden();
    await expect(
      page.locator("[data-iori-current-worktree-path]"),
    ).toHaveAttribute("data-iori-current-worktree-path", featurePath);

    await page.keyboard.press("Control+Shift+K");
    await quickOpenAll
      .locator('[data-iori-field="quick-open-all-input"]')
      .fill("project main");
    await quickOpenAll.getByRole("option", { name: /main/ }).first().click();
    await expect(
      page.locator("[data-iori-current-worktree-path]"),
    ).toHaveAttribute("data-iori-current-worktree-path", app.folder);

    await page.getByRole("tab", { name: "Files", exact: true }).click();
    await page.keyboard.press("Control+p");
    const fileQuickOpen = page.locator('[data-iori-view="quick-open"]');
    await expect(fileQuickOpen).toBeVisible();
    await fileQuickOpen
      .locator('[data-iori-field="quick-open-input"]')
      .fill("quick");
    await fileQuickOpen.locator('[data-iori-file="quick.txt"]').click();
    await expect(fileQuickOpen).toBeHidden();
    await expect(page.getByText("Quick open body")).toBeVisible();

    await page
      .getByRole("treeitem", { name: "sample.txt", exact: true })
      .click();
    const editor = page.locator('[data-iori-view="file-editor"]');
    const content = editor.locator(".cm-content");
    await expect(content).toContainText("line one");
    await content.click();
    await expect(content).toBeFocused();

    await page.keyboard.press("Control+Shift+K");
    await expect(quickOpenAll).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(quickOpenAll).toBeHidden();
    await expect(content).toBeFocused();
    await expect(content).toContainText("line one");
    await expect(content).toContainText("line two");
  },
);

test(
  "サイドバーでworktreeのピン留め・非破壊アーカイブ・作業中フィルター・再読み込み後の永続化ができる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const alphaPath = `${app.folder}-alpha`;
    const zetaPath = `${app.folder}-zeta`;
    git(app.folder, "worktree", "add", "-b", "alpha", alphaPath);
    git(app.folder, "worktree", "add", "-b", "zeta", zetaPath);

    await app.open(page);
    await openFolder(page, app);

    const zetaRow = page.locator(
      `[data-iori-worktree-path=${JSON.stringify(zetaPath)}]`,
    );
    const mainRow = page.locator(
      `[data-iori-worktree-path=${JSON.stringify(app.folder)}]`,
    );
    await zetaRow.click();
    await page.getByRole("button", { name: "Bash", exact: true }).click();
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await sendLine(terminal, "echo KEEP_ALIVE_MARK");
    await app.terminalText(id, "KEEP_ALIVE_MARK");

    await zetaRow.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
    const worktreeRows = page.locator(
      ".nav-repository .nav-worktree-button[data-iori-worktree-path]",
    );
    await expect(worktreeRows.nth(0)).toHaveAttribute(
      "data-iori-worktree-path",
      zetaPath,
    );

    await page.reload();
    await expect(worktreeRows.nth(0)).toHaveAttribute(
      "data-iori-worktree-path",
      zetaPath,
    );

    await mainRow.click();
    await zetaRow.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
    const archivedToggle = page.locator('[data-iori-action="archived-toggle"]');
    await expect(archivedToggle).toBeVisible();
    await expect(archivedToggle).toContainText("1");
    await expect(zetaRow).toBeHidden();
    const terminalsAfterArchive = await app.request("terminal.list", {});
    expect(terminalsAfterArchive.terminals.some((item) => item.id === id)).toBe(
      true,
    );

    await page.reload();
    await expect(archivedToggle).toBeVisible();

    await page
      .locator('[data-iori-action="open-agents-teams"]')
      .first()
      .click();
    const activeFilter = page.locator(
      '[data-iori-action="sidebar-active-filter"]',
    );
    await activeFilter.click();
    await expect(activeFilter).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByText("No active folders or worktrees."),
    ).toBeVisible();
    await page
      .locator('[data-iori-action="sidebar-clear-active-filter"]')
      .click();
    await expect(activeFilter).toHaveAttribute("aria-pressed", "false");
    await expect(mainRow).toBeVisible();

    await archivedToggle.click();
    await expect(zetaRow).toBeVisible();
    await zetaRow.click();
    await expect(archivedToggle).toBeHidden();
    await expect(
      page.locator("[data-iori-current-worktree-path]"),
    ).toHaveAttribute("data-iori-current-worktree-path", zetaPath);
    await expect(worktreeRows.nth(0)).toHaveAttribute(
      "data-iori-worktree-path",
      zetaPath,
    );
    await expect(page.locator(`[data-iori-terminal-id="${id}"]`)).toBeVisible();
  },
);

test(
  "フォルダー追加前でもQuick OpenでHostのRecordsやAutomationsに移動できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await expect(
      page.getByRole("main").getByRole("button", { name: "Add folder…" }),
    ).toBeVisible();
    for (const name of ["Records", "Automations"]) {
      await page.keyboard.press("Control+Shift+K");
      const quick = page.locator('[data-iori-view="quick-open-all"]');
      await expect(
        quick.getByRole("option", { name: new RegExp(name) }),
      ).toHaveCount(0);
      await quick
        .locator('[data-iori-field="quick-open-all-input"]')
        .fill(name);
      await expect(
        quick.getByRole("option", { name: new RegExp(name) }),
      ).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(
        page.locator(`[data-iori-view="${name.toLowerCase()}"]`),
      ).toBeVisible();
    }
  },
);
