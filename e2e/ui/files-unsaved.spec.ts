import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test, type App } from "./fixtures/test.ts";
import { createTeam, launch } from "./fixtures/journeys.ts";
import { git, openReading, repository } from "./support/reading.ts";

async function viewNote(page: Page, app: App, mobile: boolean) {
  await app.files({ "note.txt": "Original" });
  await openReading(page, app, mobile, "files");
  await page.getByRole("treeitem", { name: "note.txt", exact: true }).click();
  const content = page.locator('[data-iori-view="file-editor"] .cm-content');
  await expect(content).toHaveText("Original");
  return content;
}

async function openNote(page: Page, app: App, mobile = false) {
  const content = await viewNote(page, app, mobile);
  if (mobile)
    await page.getByRole("button", { name: "Edit", exact: true }).tap();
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

async function switchLayouts(
  page: Page,
  check: (layout: "mobile" | "desktop") => Promise<void>,
  mobile = { width: 700, height: 900 },
) {
  await page.setViewportSize(mobile);
  await expect(
    page.getByRole("navigation", { name: "Workspace" }),
  ).toBeVisible();
  await check("mobile");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(
    page.getByRole("tab", { name: "Files", exact: true }),
  ).toBeVisible();
  await check("desktop");
}

const longNoteModes = [
  "編集可能",
  "未保存",
  "スマホで閲覧",
  "閲覧専用",
] as const;

async function openLongNote(
  page: Page,
  app: App,
  mode: (typeof longNoteModes)[number],
) {
  const streaming = mode === "閲覧専用";
  const lines = Array.from({ length: 300 }, (_, i) => `Line ${i + 1}`);
  if (streaming) lines.push("x".repeat(20_001));
  await app.files({ "note.txt": lines.join("\n") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReading(page, app, false, "files");
  await page.getByRole("treeitem", { name: "note.txt", exact: true }).click();
  const scroller = page.locator(
    streaming
      ? '[data-iori-scroll="file-text"]'
      : '[data-iori-view="file-editor"] .cm-scroller',
  );
  const content = streaming ? scroller : scroller.locator(".cm-content");
  const first = scroller.locator('[data-iori-line="1"]');
  await expect(first).toBeInViewport();
  if (mode === "未保存") {
    await first.click();
    await page.keyboard.press("End");
    await failSave(page, app);
    await content.blur();
  }
  const rowHeight = (await first.boundingBox())!.height;
  return { scroller, content, rowHeight };
}

for (const mode of longNoteModes) {
  const phone = mode === "スマホで閲覧";

  test(
    `本文にフォーカスせずPCとモバイルを往復しても読み位置を保つ（${mode}）`,
    { tag: [phone ? "@phone" : "@desktop", "@web-only"] },
    async ({ page, registeredApp: app }) => {
      const { scroller, content, rowHeight } = await openLongNote(
        page,
        app,
        mode,
      );
      const checkPosition = async (top: number) => {
        await expect(scroller).toBeVisible();
        await expect(content).not.toBeFocused();
        await expect(scroller).toHaveJSProperty("scrollTop", top);
        const line = Math.floor(top / rowHeight) + 2;
        await expect(
          scroller.locator(`[data-iori-line="${line}"]`),
        ).toBeInViewport();
      };
      await scroller.hover();
      await page.mouse.wheel(0, 1500);
      await checkPosition(1500);
      await switchLayouts(
        page,
        async (layout) => {
          await checkPosition(layout === "mobile" ? 1500 : 2500);
          if (layout === "mobile") {
            await scroller.hover();
            await page.mouse.wheel(0, 1000);
            await checkPosition(2500);
          }
        },
        phone ? { width: 390, height: 844 } : undefined,
      );
    },
  );
}

test(
  "Markdownの整形表示にフォーカスせずPCとモバイルを往復しても読み位置を保つ",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app, isMobile }) => {
    const sections = Array.from(
      { length: 100 },
      (_, i) => `## Section ${i + 1}`,
    );
    await app.files({ "notes.md": sections.join("\n\n") });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openReading(page, app, false, "files");
    await page.getByRole("treeitem", { name: "notes.md" }).click();
    const preview = page.locator('[data-iori-scroll="file-markdown"]');
    const section = (number: number) =>
      preview.getByRole("heading", { name: `Section ${number}`, exact: true });
    const checkPosition = async (number: number) => {
      await expect(section(number)).toBeInViewport();
      await expect(preview).not.toBeFocused();
    };
    await section(40).scrollIntoViewIfNeeded();
    await checkPosition(40);
    await switchLayouts(
      page,
      async (layout) => {
        await checkPosition(layout === "mobile" ? 40 : 70);
        if (layout === "mobile") {
          await section(70).scrollIntoViewIfNeeded();
          await checkPosition(70);
        }
      },
      isMobile ? { width: 390, height: 844 } : undefined,
    );
  },
);

test(
  "PCとモバイルの表示を切り替えても本文と検索欄で入力を続けられる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const content = await openNote(page, app);
    await page.keyboard.type(" A");
    await expect(content).toHaveText("Original A");
    await switchLayouts(page, async (layout) => {
      await expect(content).toBeFocused();
      await page.keyboard.type(layout === "mobile" ? " B" : " C");
      await expect(content).toHaveText(
        layout === "mobile" ? "Original A B" : "Original A B C",
      );
    });
    await page.keyboard.press("Control+f");
    const find = page.locator('[data-iori-field="editor-find-query"]');
    await expect(find).toBeFocused();
    await switchLayouts(page, () => expect(find).toBeFocused());
  },
);

test(
  "スマホで未フォーカスまたはフォーカスを外した本文に画面回転でフォーカスしない",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const portrait = { width: 390, height: 844 };
    await page.setViewportSize(portrait);
    const content = await viewNote(page, app, true);
    const rotate = async () => {
      await expect(content).not.toBeFocused();
      await page.setViewportSize({ width: 844, height: 600 });
      await expect(
        page.getByRole("tab", { name: "Files", exact: true }),
      ).toBeVisible();
      await expect(content).toBeVisible();
      await expect(content).not.toBeFocused();
      await page.setViewportSize(portrait);
      await expect(
        page.getByRole("navigation", { name: "Workspace" }),
      ).toBeVisible();
      await expect(content).toBeVisible();
      await expect(content).not.toBeFocused();
    };
    await rotate();
    await page.getByRole("button", { name: "Edit", exact: true }).tap();
    await content.tap();
    await expect(content).toBeFocused();
    await content.blur();
    await rotate();
  },
);

test(
  "画面サイズ変更後も保存失敗と編集内容を保持し再試行できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const content = await openNote(page, app);
    await failSave(page, app);
    const error = page.locator('[data-iori-part="file-save-error"]');
    const check = async () => {
      await expect(content).toHaveText("Original changed");
      await expect(error).toBeVisible();
      await expect(error).toContainText("Could not save.");
    };
    await switchLayouts(page, check);
    await switchLayouts(page, check, { width: 820, height: 480 });
    await app.faults.clear();
    await error.getByRole("button", { name: "Retry" }).click();
    await expect(error).toBeHidden();
    await expect(
      page.locator('[data-iori-part="file-edit-status"]'),
    ).toBeHidden();
    expect(await readFile(join(app.folder, "note.txt"), "utf8")).toBe(
      "Original changed",
    );
  },
);

test(
  "競合中の上書き失敗を表示し、再び上書きして保存できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await openNote(page, app);
    await failSave(page, app);
    await app.files({ "note.txt": "External" });
    const conflict = page.locator('[data-iori-part="file-conflict-bar"]');
    const error = page.locator('[data-iori-part="file-save-error"]');
    const overwrite = conflict.getByRole("button", { name: "Overwrite" });
    await expect(conflict).toBeVisible();
    await expect(error).toBeHidden();
    await overwrite.click();
    await expect(error).toContainText("Could not save.");
    await expect(error).toBeVisible();
    await expect(error.getByRole("button", { name: "Retry" })).toBeHidden();
    await expect(
      conflict.getByRole("button", { name: "Reload" }),
    ).toBeVisible();
    await expect(overwrite).toBeVisible();
    await app.faults.clear();
    await overwrite.click();
    await expect(conflict).toBeHidden();
    await expect(error).toBeHidden();
    expect(await readFile(join(app.folder, "note.txt"), "utf8")).toBe(
      "Original changed",
    );
  },
);

test(
  "画面サイズ変更後も競合中の編集内容を保ち外部変更を上書きしない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const content = await openNote(page, app);
    await failSave(page, app);
    await app.files({ "note.txt": "External" });
    const conflict = page.locator('[data-iori-part="file-conflict-bar"]');
    await expect(conflict).toBeVisible();
    await app.faults.clear();
    await switchLayouts(page, async () => {
      await expect(content).toHaveText("Original changed");
      await expect(conflict).toBeVisible();
    });
    expect(await readFile(join(app.folder, "note.txt"), "utf8")).toBe(
      "External",
    );
  },
);

test(
  "画面サイズ変更を挟んでも保存中の追加入力を保存する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const content = await openNote(page, app);
    const saving = page.locator('[data-iori-part="file-edit-status"]');
    await app.faults.hold("files.write");
    await page.keyboard.insertText(" A");
    await expect(saving).toBeVisible();
    await page.keyboard.insertText(" B");
    await switchLayouts(page, async () => {
      await expect(content).toHaveText("Original A B");
      await expect(saving).toBeVisible();
    });
    await app.faults.clear();
    await expect(saving).toBeHidden();
    await expect(content).toHaveText("Original A B");
    expect(await readFile(join(app.folder, "note.txt"), "utf8")).toBe(
      "Original A B",
    );
  },
);

test(
  "画面サイズ変更後も非表示のFilesタブの保存失敗と編集内容を保持する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const content = await openNote(page, app);
    await failSave(page, app);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await expect(content).toBeHidden();
    await switchLayouts(page, () => expect(content).toBeHidden());
    await page.getByRole("tab", { name: "Files", exact: true }).click();
    await expect(content).toHaveText("Original changed");
    await expect(
      page.locator('[data-iori-part="file-save-error"]'),
    ).toBeVisible();
  },
);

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

test(
  "幅700pxで未保存の変更を確認するときに全ボタンがダイアログ内に収まり押せる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 700, height: 900 });
    await openNote(page, app, true);
    await failSave(page, app);
    await closeFiles(page, true);
    const dialog = page.getByRole("dialog", { name: "Save changes?" });
    await expect(dialog).toBeVisible();
    const frame = (await dialog.boundingBox())!;
    for (const name of ["Cancel", "Don't save", "Save"]) {
      const button = dialog.getByRole("button", { name, exact: true });
      await expect(button).toBeInViewport({ ratio: 1 });
      const box = (await button.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(frame.x);
      expect(box.y).toBeGreaterThanOrEqual(frame.y);
      expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
      expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height);
      await button.click({ trial: true });
    }
  },
);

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
  "PCで同じworktreeのBoard行を開いてもFilesの保存失敗と編集内容を保つ",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: "Review team" });
    const content = await openNote(page, app);
    await launch(page, "Review team");
    const board = page.getByRole("button", { name: "Board · Review team" });
    await expect(board).toBeVisible();
    const files = page.getByRole("tab", { name: "Files", exact: true });
    await files.click();
    await content.click();
    await page.keyboard.press("End");
    await failSave(page, app);
    await board.click();
    await expect(page.locator('[data-iori-view="board"]')).toBeVisible();
    await files.click();
    await expect(content).toHaveText("Original changed");
    await expect(
      page.locator('[data-iori-part="file-save-error"]'),
    ).toBeVisible();
  },
);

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
