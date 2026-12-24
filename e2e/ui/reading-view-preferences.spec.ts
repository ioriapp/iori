import { utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { openPath } from "./fixtures/journeys.ts";
import { expect, test, type App } from "./fixtures/test.ts";
import {
  clickFilesAction,
  git,
  openReading,
  repository,
} from "./support/reading.ts";

async function prepareWorktrees(app: App) {
  await repository(app.folder);
  const feature = `${app.folder}-feature`;
  git(app.folder, "worktree", "add", "-b", "feature", feature);
  await app.files({ "one.txt": "First file\n", "two.txt": "Second file\n" });
  await writeFile(join(feature, "feature.txt"), "Feature file\n");
  return feature;
}

async function openFeatureView(page: Page, name: "Files" | "Git") {
  await page.getByRole("button", { name: "feature", exact: true }).click();
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page
    .locator('[data-iori-view="workspace-start"]')
    .getByRole("button", { name, exact: true })
    .click();
}

async function enableWrap(page: Page, name = "Wrap lines") {
  const wrap = page.getByRole("button", { name, exact: true });
  if ((await wrap.getAttribute("aria-pressed")) === "true") await wrap.click();
  await wrap.click();
  await expect(wrap).toHaveAttribute("aria-pressed", "true");
  return wrap;
}

test(
  "Files でファイルや worktree を切り替えても再読み込みしても、折り返しと更新日時順を保つ",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const feature = await prepareWorktrees(app);
    const older = new Date("2020-01-01T00:00:00Z");
    await utimes(join(feature, "feature.txt"), older, older);
    await openReading(page, app, false, "files");
    await page.getByRole("treeitem", { name: "one.txt" }).click();
    const wrap = await enableWrap(page);
    await clickFilesAction(page, "Sort");
    await page
      .getByRole("menuitemradio", { name: "Sort by date modified" })
      .click();
    await page.getByRole("treeitem", { name: "two.txt" }).click();
    await expect(page.getByText("Second file")).toBeVisible();
    await expect(wrap).toHaveAttribute("aria-pressed", "true");

    await openFeatureView(page, "Files");
    const files = page.getByRole("treeitem", {
      name: /^(notes\.md|feature\.txt)$/u,
    });
    await expect(files).toContainText(["notes.md", "feature.txt"]);
    await page.getByRole("treeitem", { name: "feature.txt" }).click();
    await expect(page.getByText("Feature file")).toBeVisible();
    await expect(wrap).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(files).toContainText(["notes.md", "feature.txt"]);
    await expect(page.getByText("Feature file")).toBeVisible();
    await expect(wrap).toHaveAttribute("aria-pressed", "true");
  },
);

test(
  "Git の変更と履歴で並べて表示と折り返しを共有し、worktree の切り替えや再読み込み後もツリー表示とともに保つ",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await prepareWorktrees(app);
    await openReading(page, app, false, "git");
    await page.getByRole("button", { name: "View as tree" }).click();
    await page
      .locator('[data-iori-action="git-change-select"][data-path="one.txt"]')
      .click();
    await page.getByRole("button", { name: "Side by side" }).click();
    const wrap = await enableWrap(page);
    const expectWrappedSplit = async (text: string) => {
      await expect(
        page.locator(
          '[data-iori-part="git-diff-file"][aria-current="true"] [data-iori-scroll="git-diff-split"]',
        ),
      ).toContainText(text);
      await expect(wrap).toHaveAttribute("aria-pressed", "true");
    };
    await page
      .locator('[data-iori-action="git-change-select"][data-path="two.txt"]')
      .click();
    await expectWrappedSplit("Second file");

    await page.getByRole("tab", { name: "History" }).click();
    await page.getByRole("button", { name: /Initial notes/u }).click();
    await page
      .locator(
        '[data-iori-action="git-commit-file-select"][data-path="notes.md"]',
      )
      .click();
    await expectWrappedSplit("Initial notes");

    await openFeatureView(page, "Git");
    const tree = page.getByRole("button", {
      name: "View as list",
      pressed: true,
    });
    await page
      .locator(
        '[data-iori-action="git-change-select"][data-path="feature.txt"]',
      )
      .click();
    await expectWrappedSplit("Feature file");
    await expect(tree).toBeVisible();
    await page.reload();
    await expectWrappedSplit("Feature file");
    await expect(tree).toBeVisible();
  },
);

test(
  "CI ログの長い行の折り返しを再読み込みの後も保つ",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const forge = await app.host.forge();
    await app.open(page);
    await openPath(page, forge.repository, app.hostKey);
    await page.getByRole("button", { name: "CI failed", exact: true }).click();
    const wrap = await enableWrap(page, "Wrap long lines");
    const log = page.locator('[data-iori-view="ci-log"]');
    await expect(log).toHaveAttribute("data-wrap", "true");
    await page.reload();
    await expect(log).toHaveAttribute("data-wrap", "true");
    await expect(wrap).toHaveAttribute("aria-pressed", "true");
  },
);
