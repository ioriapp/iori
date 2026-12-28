import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "./fixtures/test.ts";
import {
  clickFilesAction,
  openReading,
  repository,
} from "./support/reading.ts";

test(
  "Filesの一覧の手前でファイルが増減しても表示位置とキーボードフォーカスを保持する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.files(
      Object.fromEntries(
        Array.from({ length: 100 }, (_, index) => [
          `entry-${String(index).padStart(3, "0")}.txt`,
          "",
        ]),
      ),
    );
    await openReading(page, app, false, "files");

    const tree = page.getByRole("tree", { name: "Files", exact: true });
    await expect(
      tree.getByRole("treeitem", { name: "entry-000.txt" }),
    ).toBeVisible();
    await tree.focus();
    for (let index = 0; index < 50; index += 1) await tree.press("ArrowDown");
    const anchor = tree.getByRole("treeitem", {
      name: "entry-050.txt",
      exact: true,
    });
    await expect(anchor).toHaveAttribute("data-focused", "true");
    await expect(anchor).toBeInViewport();

    // Move the focused row into the middle of the viewport, leaving room for
    // a marker after it that confirms the refreshed listing has been rendered.
    const treeBox = (await tree.boundingBox())!;
    const rowBox = (await anchor.boundingBox())!;
    await page.mouse.move(
      treeBox.x + treeBox.width / 2,
      treeBox.y + treeBox.height / 2,
    );
    await page.mouse.wheel(0, rowBox.y - treeBox.y - treeBox.height / 2);
    await expect(
      tree.getByRole("treeitem", { name: "entry-056.txt", exact: true }),
    ).toBeInViewport();
    await expect(anchor).toBeInViewport();
    const initialY = (await anchor.boundingBox())!.y - treeBox.y;

    const added = Object.fromEntries(
      Array.from({ length: 8 }, (_, index) => [`earlier-${index}.txt`, ""]),
    );
    const markerName = "entry-051-extra.txt";
    added[markerName] = "";
    const marker = tree.getByRole("treeitem", {
      name: markerName,
      exact: true,
    });
    await app.files(added);
    await expect(marker).toBeInViewport();
    await expect(anchor).toBeInViewport();
    expect(
      Math.abs(
        (await anchor.boundingBox())!.y -
          (await tree.boundingBox())!.y -
          initialY,
      ),
    ).toBeLessThan(rowBox.height / 2);
    await expect(anchor).toHaveAttribute("data-focused", "true");
    await expect(tree).toBeFocused();

    for (const name of Object.keys(added)) await rm(join(app.folder, name));
    await expect(marker).toHaveCount(0);
    await expect(anchor).toBeInViewport();
    expect(
      Math.abs(
        (await anchor.boundingBox())!.y -
          (await tree.boundingBox())!.y -
          initialY,
      ),
    ).toBeLessThan(rowBox.height / 2);
    await expect(anchor).toHaveAttribute("data-focused", "true");
    await expect(tree).toBeFocused();
  },
);

test(
  "ワークスペースの除外設定を保存するとFilesの一覧・絞り込み・全文検索に反映され既定に戻せる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await mkdir(join(app.folder, "build-out"), { recursive: true });
    await app.files({
      "sample.gen.ts": "needle hidden\n",
      "sample.ts": "needle visible\n",
    });
    await openReading(page, app, false, "files");

    const tree = page.getByRole("tree", { name: "Files", exact: true });
    const generated = tree.getByRole("treeitem", {
      name: "sample.gen.ts",
      exact: true,
    });
    const retained = tree.getByRole("treeitem", {
      name: "sample.ts",
      exact: true,
    });
    await expect(generated).toBeVisible();
    await expect(retained).toBeVisible();

    await clickFilesAction(page, "Filter by file name");
    const filter = page.getByRole("textbox", { name: "Filter by file name" });
    await filter.fill("sample");
    const filtered = page.locator('[data-iori-scroll="file-find"]');
    const filteredGenerated = filtered.getByRole("treeitem", {
      name: "sample.gen.ts",
    });
    const filteredRetained = filtered.getByRole("treeitem", {
      name: "sample.ts",
    });
    await expect(filteredGenerated).toBeVisible();
    await expect(filteredRetained).toBeVisible();

    await page.keyboard.press("Control+Shift+f");
    const search = page.locator('[data-iori-view="workspace-search"]');
    await search
      .locator('[data-iori-field="workspace-search-input"]')
      .fill("needle");
    const searchGenerated = search.locator(
      '[data-iori-action="workspace-search-match"][data-iori-file="sample.gen.ts"]',
    );
    const searchRetained = search.locator(
      '[data-iori-action="workspace-search-match"][data-iori-file="sample.ts"]',
    );
    await expect(searchGenerated).toBeVisible();
    await expect(searchRetained).toBeVisible();

    const openSettings = async () => {
      await page
        .locator("[data-iori-workspace-path]")
        .first()
        .click({ button: "right" });
      await page.locator('[data-iori-action="workspace-settings"]').click();
      await page
        .getByRole("heading", { name: "Files", exact: true })
        .scrollIntoViewIfNeeded();
    };
    await openSettings();
    const settings = page.locator(
      '[data-iori-view="workspace-files-settings"]',
    );
    await expect(settings).toBeVisible();
    for (const pattern of [
      "**/.git",
      "**/.svn",
      "**/.hg",
      "**/.jj",
      "**/.DS_Store",
      "**/Thumbs.db",
    ]) {
      await expect(settings.getByText(pattern, { exact: true })).toBeVisible();
    }
    await expect(settings.locator("[data-iori-exclude-row]")).toHaveCount(6);

    const pattern = settings.getByRole("textbox", {
      name: "Exclude Pattern...",
    });
    const add = settings.getByRole("button", {
      name: "Add Pattern",
      exact: true,
    });
    await pattern.fill("!**/*.gen.ts");
    await add.click();
    await expect(pattern).toHaveAttribute("aria-invalid", "true");
    await expect(
      settings.getByText("Negated patterns starting with ! are not supported."),
    ).toBeVisible();
    await expect(
      settings.getByText("!**/*.gen.ts", { exact: true }),
    ).toHaveCount(0);

    await pattern.fill("**/*.gen.ts");
    await add.click();
    await expect(
      settings.getByText("**/*.gen.ts", { exact: true }),
    ).toBeVisible();
    const save = settings.getByRole("button", { name: "Save", exact: true });
    await save.click();
    await expect(
      settings.getByText("Settings saved", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(searchGenerated).toHaveCount(0);
    await expect(searchRetained).toBeVisible();
    await search.getByRole("button", { name: "Close", exact: true }).click();
    await expect(filteredGenerated).toHaveCount(0);
    await expect(filteredRetained).toBeVisible();
    await filter.press("Escape");
    await expect(generated).toHaveCount(0);
    await expect(retained).toBeVisible();

    await openSettings();
    await settings
      .getByRole("button", { name: "Reset to defaults", exact: true })
      .click();
    await save.click();
    await expect(
      settings.getByText("Settings saved", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(generated).toBeVisible();
    await expect(retained).toBeVisible();
  },
);

test(
  "ファイルツリーの行を右クリックしてファイルツリーから除外しUndoで復帰できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await mkdir(join(app.folder, "build-out"), { recursive: true });
    await app.files({
      "keep.ts": "keep\n",
      "skip.gen.ts": "skip\n",
      "build-out/artifact.txt": "artifact\n",
    });
    await openReading(page, app, false, "files");

    const tree = page.getByRole("tree", { name: "Files", exact: true });
    const keepRow = tree.getByRole("treeitem", {
      name: "keep.ts",
      exact: true,
    });
    const fileRow = tree.getByRole("treeitem", {
      name: "skip.gen.ts",
      exact: true,
    });
    const folderRow = tree.getByRole("treeitem", {
      name: "build-out",
      exact: true,
    });
    await expect(keepRow).toBeVisible();
    await expect(fileRow).toBeVisible();
    await expect(folderRow).toBeVisible();

    await tree.click({ button: "right" });
    await expect(
      page.getByRole("menuitem", { name: "New file…", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", {
        name: "Exclude from file tree",
        exact: true,
      }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");

    await fileRow.click({ button: "right" });
    const excludeMenuItem = page.getByRole("menuitem", {
      name: "Exclude from file tree",
      exact: true,
    });
    await expect(excludeMenuItem).toBeVisible();
    await excludeMenuItem.click();

    await expect(fileRow).toHaveCount(0);
    await expect(keepRow).toBeVisible();
    const toast = page.locator('[data-iori-state="files-exclude-toast"]');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(
      'Excluded "skip.gen.ts" from the file tree.',
    );
    const undo = toast.getByRole("button", { name: "Undo", exact: true });
    await expect(undo).toBeVisible();
    await undo.click();

    await expect(toast).toHaveCount(0);
    await expect(fileRow).toBeVisible();

    await folderRow.click({ button: "right" });
    await expect(excludeMenuItem).toBeVisible();
    await excludeMenuItem.click();

    await expect(folderRow).toHaveCount(0);
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(
      'Excluded "build-out" from the file tree.',
    );
    await toast.getByRole("button", { name: "Undo", exact: true }).click();

    await expect(toast).toHaveCount(0);
    await expect(folderRow).toBeVisible();
  },
);
