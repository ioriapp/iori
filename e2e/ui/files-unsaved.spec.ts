import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test, type App } from "./fixtures/test.ts";
import { git, openReading, repository } from "./support/reading.ts";

async function openNote(page: Page, app: App, mobile = false) {
  await app.files({ "note.txt": "Original" });
  await openReading(page, app, mobile, "files");
  await page.getByRole("treeitem", { name: "note.txt", exact: true }).click();
  if (mobile)
    await page.getByRole("button", { name: "Edit", exact: true }).tap();
  const content = page.locator('[data-iori-view="file-editor"] .cm-content');
  await expect(content).toHaveText("Original");
  await content.click();
  await page.keyboard.press("End");
  return content;
}

async function failSave(page: Page, app: App) {
  await app.faults.fail("files.write");
  await page.keyboard.type(" changed");
  await expect(
    page.locator('[data-iori-part="file-save-error"]'),
  ).toBeVisible();
}

async function closeFiles(page: Page, mobile: boolean) {
  if (mobile) {
    await page
      .locator('[data-iori-part="mobile-location"]')
      .getByRole("button", { name: "More actions" })
      .tap();
    await page.getByRole("menuitem", { name: "Close tab" }).tap();
  } else {
    await page.getByRole("button", { name: "Files Close" }).click();
  }
}

for (const mobile of [false, true]) {
  test(
    `${mobile ? "スマホ" : "PC"}で Files タブを閉じる前に保存できない編集を確認し、キャンセル後に再保存できる`,
    { tag: [mobile ? "@phone" : "@desktop", "@web-only"] },
    async ({ page, registeredApp: app }) => {
      const content = await openNote(page, app, mobile);
      await failSave(page, app);
      const close = () => closeFiles(page, mobile);
      await close();
      const dialog = page.getByRole("dialog", { name: "Save changes?" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(content).toHaveText("Original changed");
      await close();
      await app.faults.clear();
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(content).toBeHidden();
      await expect(dialog).toBeHidden();
      expect(await readFile(join(app.folder, "note.txt"), "utf8")).toBe(
        "Original changed",
      );
    },
  );
}

test(
  "別の worktree へ移る前に保存できない編集を確認する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const child = app.folder + "-feature";
    git(app.folder, "worktree", "add", "-b", "feature", child);
    const content = await openNote(page, app);
    await failSave(page, app);
    const target = page.locator(
      `[data-iori-worktree-path=${JSON.stringify(child)}]`,
    );
    await target.click();
    const dialog = page.getByRole("dialog", { name: "Save changes?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(content).toHaveText("Original changed");
    await target.click();
    await dialog.getByRole("button", { name: "Don't save" }).click();
    await expect(content).toBeHidden();
  },
);

test(
  "自動保存中に追加入力しても外部変更として再読み込みや競合表示をしない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    let reads = 0;
    page.on("websocket", (socket) => {
      socket.on("framesent", ({ payload }) => {
        if (String(payload).includes("files.read")) reads++;
      });
    });
    const content = await openNote(page, app);
    const initialReads = reads;
    const saving = page.locator('[data-iori-part="file-edit-status"]');
    await app.faults.hold("files.write");
    await page.keyboard.insertText(" A");
    await expect(saving).toBeVisible();
    await page.keyboard.insertText(" B");
    // Replacing the hold releases the first write and holds the next one
    // until the editor displays the size saved by the first write.
    await app.faults.hold("files.write");
    await expect(
      page.locator('[data-iori-part="file-info-bar"]'),
    ).toContainText("10 B");
    await app.faults.clear();
    await expect(saving).toBeHidden();
    await expect(
      page.locator('[data-iori-part="file-conflict-bar"]'),
    ).toBeHidden();
    await expect(content).toHaveText("Original A B");
    expect(await readFile(join(app.folder, "note.txt"), "utf8")).toBe(
      "Original A B",
    );
    expect(reads).toBe(initialReads);
  },
);

test(
  "自動再読み込み中の入力と元に戻す履歴を保持する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    let onRead: (() => void) | undefined;
    page.on("websocket", (socket) => {
      socket.on("framesent", ({ payload }) => {
        if (String(payload).includes("files.read")) onRead?.();
      });
    });
    const content = await openNote(page, app);
    await app.faults.hold("files.read");
    const reloading = new Promise<void>((resolve) => {
      onRead = resolve;
    });
    await app.files({ "note.txt": "External" });
    await reloading;
    await page.keyboard.insertText(" changed");
    await app.faults.clear();
    await expect(
      page.locator('[data-iori-part="file-conflict-bar"]'),
    ).toBeVisible();
    await expect(content).toHaveText("Original changed");
    await page.keyboard.press("Control+z");
    await expect(content).toHaveText("Original");
  },
);

test(
  "編集中のファイルを外部で削除しても本文を保持して元の場所へ保存できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const content = await openNote(page, app);
    await app.faults.hold("files.write");
    await page.keyboard.type(" changed");
    await expect(
      page.locator('[data-iori-part="file-edit-status"]'),
    ).toBeVisible();
    const file = join(app.folder, "note.txt");
    await rm(file);
    const conflict = page.locator('[data-iori-part="file-conflict-bar"]');
    await expect(conflict).toBeVisible();
    await expect(content).toHaveText("Original changed");
    await app.faults.clear();
    await conflict.getByRole("button", { name: "Overwrite" }).click();
    await expect(conflict).toBeHidden();
    expect(await readFile(file, "utf8")).toBe("Original changed");
  },
);

for (const [kind, data] of [
  ["バイナリ", Buffer.from([0, 1, 2])],
  ["大容量ファイル", "long line\n".repeat(220000)],
] as const) {
  test(
    `外部で${kind}に置換しても再読み込みを選ぶまで未保存の本文を保持する`,
    { tag: ["@desktop", "@web-only"] },
    async ({ page, registeredApp: app }) => {
      const content = await openNote(page, app);
      await failSave(page, app);
      await writeFile(join(app.folder, "note.txt"), data);
      const conflict = page.locator('[data-iori-part="file-conflict-bar"]');
      await expect(conflict).toBeVisible();
      await expect(content).toHaveText("Original changed");
      await conflict.getByRole("button", { name: "Reload" }).click();
      await expect(content).toBeHidden();
    },
  );
}
