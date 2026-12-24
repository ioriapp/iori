import type { Page } from "@playwright/test";
import { expect, openFolder, test } from "./fixtures/test.ts";
import { repository } from "./support/reading.ts";

async function openInNewWindow(page: Page, name: "Files" | "Git") {
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page
    .locator('[data-iori-view="workspace-start"]')
    .getByRole("button", { name, exact: true })
    .click();
  await page.getByRole("tab", { name, exact: true }).click({ button: "right" });
  const [popout] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("menuitem", { name: "Move into New Window" }).click(),
  ]);
  await expect(
    popout.getByRole("button", { name: "Move to Main Window" }),
  ).toBeVisible();
  await expect(
    popout.getByText("Could not load what this window should show."),
  ).toHaveCount(0);
  return popout;
}

async function returnToMain(popout: Page) {
  await Promise.all([
    popout.waitForEvent("close"),
    popout.getByRole("button", { name: "Move to Main Window" }).click(),
  ]);
}

test(
  "招待で登録したHostの再読み込み後にFilesとGitを別ウィンドウで開きメインに戻せる",
  { tag: ["@desktop", "@windows-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({
      "notes.md": "# Changed notes\n",
      "draft.txt": "Second diff\n",
    });
    await app.open(page);
    // Reload the saved Host from SQLite instead of using the invitation in memory.
    await page.reload();
    await openFolder(page, app);
    await expect(
      page.getByRole("button", { name: "New worktree" }),
    ).toBeVisible();

    const files = await openInNewWindow(page, "Files");
    await expect(
      files.getByRole("treeitem", { name: "notes.md" }),
    ).toBeVisible();
    await returnToMain(files);
    await expect(
      page.getByRole("treeitem", { name: "notes.md" }),
    ).toBeVisible();

    const git = await openInNewWindow(page, "Git");
    const draft =
      '[data-iori-action="git-change-select"][data-path="draft.txt"]';
    const selected =
      '[data-iori-part="git-diff-file"][data-path="draft.txt"][aria-current="true"]';
    await git.locator(draft).click();
    await expect(git.locator(selected)).toContainText("Second diff");
    await returnToMain(git);
    await expect(page.locator(draft)).toHaveAttribute("aria-current", "true");
    await expect(page.locator(selected)).toContainText("Second diff");
  },
);
