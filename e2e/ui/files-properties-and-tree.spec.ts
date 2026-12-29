import { mkdir, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test, type App } from "./fixtures/test.ts";
import {
  clickFilesAction,
  git,
  openReading,
  repository,
} from "./support/reading.ts";

function row(page: Page, name: string | RegExp) {
  return page.getByRole("treeitem", { name, exact: true });
}

function properties(page: Page) {
  return page.getByRole("dialog", { name: "Properties" });
}

test(
  "メニューを開いたまま上にファイルが増えても元のファイルのプロパティが開く",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.files({ "report.txt": "original" });
    await openReading(page, app, false, "files");
    await row(page, "report.txt").click({ button: "right" });
    const action = page.getByRole("menuitem", { name: "Properties" });
    await expect(action).toBeVisible();
    await app.files({ "earlier.txt": "added" });
    await expect(
      page.getByText("earlier.txt", { exact: true }).filter({ visible: true }),
    ).toBeVisible();
    await action.click();
    await expect(properties(page)).toContainText("report.txt");
  },
);

test(
  "情報バーとプロパティにファイルの詳細、フォルダーの項目数、開いたフォルダーの外へのリンク先が表示される",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const source = "export const a = 1;\r\nexport const b = 2;\r\n";
    const path = join(app.folder, "src", "app.ts");
    const modified = new Date("2023-06-15T12:00:00Z");
    await mkdir(join(app.folder, "src", "nested"), { recursive: true });
    await app.files({ "src/nested/helper.ts": "export {};\n" });
    await writeFile(path, source);
    await utimes(path, modified, modified);
    // The target and the repository both belong to this test's temporary Host.
    const target = join(app.folder, "..", "outside.txt");
    await writeFile(target, "Outside file\n");
    await symlink(target, join(app.folder, "outside-link"));
    await openReading(page, app, false, "files");

    const src = row(page, "src");
    await src.click();
    await row(page, "app.ts").click();
    const bar = page.locator('[data-iori-part="file-info-bar"]');
    const bytes = Buffer.byteLength(source);
    await expect(bar).toBeVisible();
    for (const fact of [
      `${bytes} B`,
      /Jun(?:e)? \d+, 2023/u,
      "CRLF",
      "UTF-8",
    ]) {
      await expect(bar.getByText(fact, { exact: true })).toBeVisible();
    }

    await bar.click();
    const dialog = properties(page);
    for (const fact of [
      "app.ts",
      "Text",
      "Size",
      `${bytes} bytes`,
      "Lines",
      "2 lines",
      "Encoding",
      "UTF-8",
      "End of line",
      "CRLF",
      "Language",
      /^typescript$/iu,
      "Date modified",
      /Jun(?:e)? \d+, 2023/u,
      "Permissions",
      /^[rwx-]{9} \([0-7]+\)$/u,
      "Location",
      "src/app.ts",
      path,
    ]) {
      await expect(dialog.getByText(fact, { exact: true })).toBeVisible();
    }
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    await close.click();
    await expect(dialog).toBeHidden();

    const menuItem = page.getByRole("menuitem", {
      name: "Properties",
      exact: true,
    });
    await src.click({ button: "right" });
    await menuItem.click();
    await expect(dialog.getByText("Folder", { exact: true })).toBeVisible();
    await expect(
      dialog.getByText(/^2 items \(1 folders?, 1 files?\)$/u),
    ).toBeVisible();
    await expect(dialog.getByText("Size", { exact: true })).toHaveCount(0);
    await close.click();

    await row(page, /^outside-link/u).click({ button: "right" });
    await menuItem.click();
    await expect(
      dialog.getByText("Outside open folder", { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText("Link target", { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByText(target, { exact: true })).toBeVisible();
    for (const label of ["Size", "Lines", "Encoding"]) {
      await expect(dialog.getByText(label, { exact: true })).toHaveCount(0);
    }
    await close.click();
  },
);

test(
  "Git の変更と未追跡のファイルにバッジが付き、祖先フォルダーに変更インジケーターが表示される",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await mkdir(join(app.folder, "src"));
    await app.files({ "src/app.ts": "export const value = 1;\n" });
    git(app.folder, "add", "src/app.ts");
    git(app.folder, "commit", "-m", "Track app.ts");
    await mkdir(join(app.folder, "docs", "drafts"), { recursive: true });
    await app.files({
      "src/app.ts": "export const value = 2;\n",
      "docs/drafts/new.md": "# Draft\n",
    });
    await openReading(page, app, false, "files");

    for (const name of ["src", "docs", "drafts"]) {
      const folder = row(page, name);
      await expect(
        folder.locator('[data-iori-git-dirty="true"]'),
      ).toBeVisible();
      await folder.click();
    }
    for (const [name, status, letter] of [
      ["app.ts", "modified", "M"],
      ["new.md", "untracked", "U"],
    ] as const) {
      const badge = row(page, name).locator(
        `[data-iori-git-status="${status}"]`,
      );
      await expect(badge).toBeVisible();
      await expect(badge).toHaveText(letter);
    }
  },
);

test(
  "ファイルツリーを更新日時順にすると再読み込み後も順序が保たれ、名前順に戻せる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const oldest = "a-oldest.txt";
    const newest = "z-newest.txt";
    await app.files({ [oldest]: "old", [newest]: "new" });
    for (const [name, date] of [
      [oldest, new Date("2020-01-01T00:00:00Z")],
      [newest, new Date("2024-01-01T00:00:00Z")],
    ] as const) {
      await utimes(join(app.folder, name), date, date);
    }
    await openReading(page, app, false, "files");
    const files = row(page, oldest).or(row(page, newest));
    await expect(files).toContainText([oldest, newest]);

    const byDate = page.getByRole("menuitemradio", {
      name: "Sort by date modified",
    });
    await clickFilesAction(page, "Sort");
    await byDate.click();
    await expect(files).toContainText([newest, oldest]);
    await page.reload();
    await expect(files).toContainText([newest, oldest]);

    await clickFilesAction(page, "Sort");
    await expect(byDate).toBeChecked();
    await page.getByRole("menuitemradio", { name: "Sort by name" }).click();
    await expect(files).toContainText([oldest, newest]);
  },
);

async function openNestedFile(page: Page, app: App, mobile: boolean) {
  await repository(app.folder);
  await mkdir(join(app.folder, "src", "nested"), { recursive: true });
  await app.files({ "src/nested/main.ts": "export const main = true;\n" });
  await openReading(page, app, mobile, "files");
  await row(page, "src").click();
  await row(page, "nested").click();
  await row(page, "main.ts").click();
}

test(
  "パンくずで親フォルダーを選ぶと折りたたんだファイルツリーがその階層まで開く",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await openNestedFile(page, app, false);
    const parent = row(page, "nested");
    await clickFilesAction(page, "Collapse all");
    await expect(parent).toBeHidden();
    await page
      .getByRole("button", { name: "Open folder in file tree: nested" })
      .click();
    await expect(parent).toHaveAttribute("aria-expanded", "true");
    await expect(row(page, "main.ts")).toBeInViewport();
  },
);

test(
  "スマホで本文下端の情報バーからプロパティを開いて閉じられる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await openNestedFile(page, app, true);
    await page.locator('[data-iori-part="file-info-bar"]').tap();
    const dialog = properties(page);
    await expect(
      dialog.getByText("src/nested/main.ts", { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByText("UTF-8", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).tap();
    await expect(dialog).toBeHidden();
  },
);

test(
  "切断中のフォルダー展開で未接続と再試行を示し、復帰後に内容を表示する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await mkdir(join(app.folder, "nested"));
    await writeFile(join(app.folder, "nested", "note.txt"), "hello");
    await openReading(page, app, false, "files");
    const files = page.locator('[data-iori-view="files"]');
    await expect(row(page, "nested")).toBeVisible();
    await app.host.stop();
    await expect(
      files.getByText("Disconnected", { exact: true }).first(),
    ).toBeVisible();
    await row(page, "nested").click();
    const retry = files
      .getByRole("tree")
      .getByRole("button", { name: "Retry" });
    await expect(retry).toBeVisible();
    await retry.click();
    await app.host.start();
    await expect(row(page, "note.txt")).toBeVisible();
  },
);
