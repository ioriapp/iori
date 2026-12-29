import {
  chooseSaveDestination,
  textContrast,
  fileManagerReveals,
  longPress,
  observeZipRequests,
} from "./fixtures/browser.ts";
import type { Locator, Page } from "@playwright/test";
import type { App } from "./fixtures/test.ts";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  test,
  expect,
  openFolder,
  visibleTerminal,
  sendLine,
  terminalId,
  useLoopbackHost,
} from "./fixtures/test.ts";
import {
  clickFilesAction,
  git,
  openReading,
  png,
  repository,
} from "./support/reading.ts";

type Args = { page: Page; registeredApp: App };

function openContextMenu(target: Locator, mobile: boolean) {
  return mobile ? longPress(target) : target.click({ button: "right" });
}

function clickOrTap(target: Locator, mobile: boolean) {
  return mobile ? target.tap() : target.click();
}

function switchWorktree(mobile: boolean) {
  return async ({ page, registeredApp: app }: Args) => {
    await repository(app.folder);
    const child = `${app.folder}-feature`;
    git(app.folder, "worktree", "add", "-b", "feature", child);
    await writeFile(join(child, "notes.md"), "# Feature notes\n");
    await openReading(page, app, mobile, "files");
    if (mobile)
      await page.getByRole("button", { name: "Back to list" }).click();
    await page
      .locator(`[data-iori-worktree-path=${JSON.stringify(child)}]`)
      .click();
    if (mobile) {
      await page
        .getByRole("navigation", { name: "Workspace" })
        .getByRole("button", { name: "Files", exact: true })
        .tap();
    } else {
      await page.getByRole("button", { name: "New tab", exact: true }).click();
      await page.locator('[data-iori-action="workspace-open-files"]').click();
    }
    await page.getByRole("treeitem", { name: "notes.md" }).click();
    await expect(
      page.getByRole("heading", { name: "Feature notes" }),
    ).toBeVisible();
    if (mobile) await app.back(page);
    await page.locator('[data-iori-field="files-worktree"]').click();
    await page
      .locator(`[data-iori-worktree-choice=${JSON.stringify(app.folder)}]`)
      .click();
    await page.getByRole("treeitem", { name: "notes.md" }).click();
    await expect(
      page.getByRole("heading", { name: "Initial notes" }),
    ).toBeVisible();
  };
}

function readFiles(mobile: boolean) {
  return async ({ page, registeredApp: app }: Args) => {
    await repository(app.folder);
    await openReading(page, app, mobile, "files");
    await page.getByRole("treeitem", { name: "notes.md" }).click();
    await expect(
      page.getByRole("heading", { name: "Initial notes" }),
    ).toBeVisible();
    if (mobile) await app.back(page);
    await page.getByRole("treeitem", { name: "image.png" }).click();
    await expect(page.locator('[data-iori-part="file-image"]')).toBeVisible();
  };
}

function upload(mobile: boolean) {
  return async ({ page, registeredApp: app }: Args) => {
    await repository(app.folder);
    await mkdir(join(app.folder, "uploads"));
    await openReading(page, app, mobile, "files");
    await page
      .getByRole("treeitem", { name: "uploads" })
      .click({ button: "right" });
    if (mobile)
      await expect(
        page.getByRole("menu").getByText("uploads", { exact: true }),
      ).toBeVisible();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("menuitem", { name: "Upload files…" }).click();
    await (
      await chooser
    ).setFiles({
      name: "uploaded.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Uploaded content"),
    });
    await page.getByRole("treeitem", { name: "uploads" }).click();
    await page.getByRole("treeitem", { name: "uploaded.txt" }).click();
    await expect(page.getByText("Uploaded content")).toBeVisible();
  };
}

test(
  "Filesでworktreeを切り替えて内容を見る",
  { tag: "@desktop" },
  switchWorktree(false),
);
test(
  "スマホでFilesでworktreeを切り替えて内容を見る",
  { tag: "@phone" },
  switchWorktree(true),
);

test(
  "Filesの一覧からMarkdownと画像を開く",
  { tag: "@desktop" },
  readFiles(false),
);

// Headless Chromium on Linux otherwise rounds glyph widths to whole pixels.
const fractionalTextTest = test.extend({
  launchOptions: { args: ["--font-render-hinting=none"] },
});

fractionalTextTest(
  "Filesのツリーに収まる名前を省略せず、タブとパンくずでも全文を表示する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await mkdir(join(app.folder, "docs"));
    await mkdir(join(app.folder, "utils"));
    await app.files({ "README.md": "# Project", "index.ts": "export {}" });
    await openReading(page, app, false, "files");
    await page.getByRole("treeitem", { name: "index.ts" }).click();
    for (const name of ["docs", "utils", "README.md", "index.ts"]) {
      const row = page.getByRole("treeitem", { name, exact: true });
      await expect(row.locator("[data-iori-full-name]")).toHaveText(name);
    }
    const tab = page.getByRole("tab", { name: "index.ts", exact: true });
    const path = page.getByRole("navigation", { name: "Path" });
    await expect(tab.locator("[data-iori-full-name]")).toHaveText("index.ts");
    await expect(path.locator("[data-iori-full-name]")).toHaveText("index.ts");
  },
);

test(
  "同じPCのFilesからOSのファイルマネージャーで表示できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const reveals = await fileManagerReveals(page);
    expect((await app.request("host.info", {})).connectionScope).toBe(
      "network",
    );
    await useLoopbackHost(app);
    await repository(app.folder);
    await mkdir(join(app.folder, "sub"));
    const outside = join(app.folder, "..", "external.md");
    await writeFile(outside, "# External document\n");
    await openReading(page, app, false, "files");
    const reveal = page.locator(
      '[data-iori-action="files-reveal-in-file-manager"]',
    );
    const expected: { path: string; openDirectory: boolean }[] = [];
    const select = async (path: string, openDirectory = false) => {
      await expect(reveal).toBeVisible();
      await reveal.click();
      expected.push({ path, openDirectory });
      await reveals.expectRequests(expected);
      await expect(reveal).toHaveCount(0);
    };

    await page
      .getByRole("treeitem", { name: "notes.md" })
      .click({ button: "right" });
    await select(join(app.folder, "notes.md"));
    await page
      .getByRole("treeitem", { name: "sub" })
      .click({ button: "right" });
    await select(join(app.folder, "sub"));
    await page.getByRole("tree", { name: "Files" }).click({ button: "right" });
    await select(app.folder, true);

    await page.getByRole("treeitem", { name: "notes.md" }).click();
    await expect(
      page.getByRole("heading", { name: "Initial notes" }),
    ).toBeVisible();
    await page
      .getByRole("navigation", { name: "Path" })
      .click({ button: "right" });
    await select(join(app.folder, "notes.md"));
    await page.getByRole("treeitem", { name: "image.png" }).click();
    await expect(page.locator('[data-iori-part="file-image"]')).toBeVisible();
    await page
      .getByRole("tab", { name: "notes.md", exact: true })
      .click({ button: "right" });
    await select(join(app.folder, "notes.md"));

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Bash" })
      .click();
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    const uri = pathToFileURL(outside).href;
    await sendLine(
      terminal,
      `printf '\\033[2J\\033[H\\033]8;;%s\\007Open document\\033]8;;\\007\\n' '${uri}'`,
    );
    await app.terminalText(id, `\x1b]8;;${uri}\x07Open document\x1b]8;;\x07`);
    await expect(terminal.getByRole("textbox")).toBeFocused();
    await terminal.locator(".xterm-screen").click({ position: { x: 1, y: 1 } });
    const standalone = page.locator('[data-iori-view="file"]');
    await expect(
      standalone.getByRole("heading", { name: "External document" }),
    ).toBeVisible();
    await standalone
      .getByRole("navigation", { name: "Path" })
      .click({ button: "right" });
    await select(outside);
  },
);

test(
  "別のPCとして接続したHostのFilesではOSのファイルマネージャーで表示する操作が出ない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    expect((await app.request("host.info", {})).connectionScope).toBe(
      "network",
    );
    await repository(app.folder);
    await openReading(page, app, false, "files");
    await page
      .getByRole("treeitem", { name: "notes.md" })
      .click({ button: "right" });
    await expect(
      page.getByRole("menuitem", { name: "Download…" }),
    ).toBeVisible();
    await expect(
      page.locator('[data-iori-action="files-reveal-in-file-manager"]'),
    ).toHaveCount(0);
  },
);

test(
  "スマホのFilesでは同じマシンでもOSのファイルマネージャーで表示する操作が出ない",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await useLoopbackHost(app);
    await repository(app.folder);
    await openReading(page, app, true, "files");
    await page
      .getByRole("treeitem", { name: "notes.md" })
      .click({ button: "right" });
    await expect(
      page.getByRole("menuitem", { name: "Download…" }),
    ).toBeVisible();
    await expect(
      page.locator('[data-iori-action="files-reveal-in-file-manager"]'),
    ).toHaveCount(0);
  },
);

test(
  "ファイルのタブではローカルのfile URIを開けるがFilesでは開けない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const outside = join(app.folder, "..", "external-docs");
    await mkdir(outside);
    const imagePath = join(outside, "figure.png");
    const linkPath = join(outside, "linked.md");
    const documentPath = join(outside, "external.md");
    const imageUri = pathToFileURL(imagePath).href;
    const documentUri = pathToFileURL(documentPath).href;
    const imageAlts = [
      "File URI image",
      "HTML file URI image",
      "Picture file URI image",
    ];
    const rejectedAlts = ["Bad scheme", "Remote file"];
    const markdown = [
      "# Local media",
      `![${imageAlts[0]}](${imageUri})`,
      `<img src="${imageUri}" alt="${imageAlts[1]}">`,
      `<picture><source srcset="${imageUri} 1x"><img src="missing.png" alt="${imageAlts[2]}"></picture>`,
      `[Linked doc](${pathToFileURL(linkPath).href})`,
      `![${rejectedAlts[0]}](javascript:alert(1))`,
      `![${rejectedAlts[1]}](file://attacker.invalid/share/a.png)`,
    ].join("\n\n");
    await writeFile(imagePath, png);
    await writeFile(linkPath, "# Linked document\n");
    await writeFile(documentPath, markdown);
    await writeFile(join(app.folder, "local.md"), markdown);

    await openReading(page, app, false, "files");
    await page.getByRole("treeitem", { name: "local.md" }).click();
    const files = page.locator('[data-iori-view="files"]');
    const standalone = page.locator('[data-iori-view="file"]');
    await expect(
      files.getByRole("heading", { name: "Local media" }),
    ).toBeVisible();
    for (const alt of [...imageAlts, ...rejectedAlts]) {
      await expect(files.getByText(alt, { exact: true })).toBeVisible();
      await expect(
        files.getByRole("img", { name: alt, exact: true }),
      ).toHaveCount(0);
    }
    await files.getByRole("link", { name: "Linked doc" }).click();
    await expect(
      files.getByRole("heading", { name: "Local media" }),
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "linked.md", exact: true }),
    ).toHaveCount(0);

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Bash" })
      .click();
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await sendLine(
      terminal,
      `printf '\\033[2J\\033[H\\033]8;;%s\\007Open document\\033]8;;\\007\\n' '${documentUri}'`,
    );
    await app.terminalText(
      id,
      `\x1b]8;;${documentUri}\x07Open document\x1b]8;;\x07`,
    );
    await expect(terminal.getByRole("textbox")).toBeFocused();
    await terminal.locator(".xterm-screen").click({ position: { x: 1, y: 1 } });
    const document = standalone.filter({
      has: page.getByRole("heading", { name: "Local media" }),
    });
    await expect(document).toBeVisible();
    for (const alt of imageAlts) {
      const image = document.getByRole("img", { name: alt, exact: true });
      await expect(image).toBeVisible();
      await expect(image).toHaveAttribute("src", /^blob:/u);
    }
    for (const alt of rejectedAlts) {
      await expect(document.getByText(alt, { exact: true })).toBeVisible();
      await expect(
        document.getByRole("img", { name: alt, exact: true }),
      ).toHaveCount(0);
    }
    await document.getByRole("link", { name: "Linked doc" }).click();
    await expect(
      standalone.getByRole("heading", { name: "Linked document" }),
    ).toBeVisible();
  },
);

test(
  "Filesの画像を縮小しても中央に表示し、拡大とスクロールで見たい位置を保つ",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await writeFile(
      join(app.folder, "large.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><rect width="1200" height="1200" fill="blue"/></svg>',
    );
    await openReading(page, app, false, "files");
    await page.getByRole("treeitem", { name: "large.svg" }).click();
    const image = page.locator('[data-iori-part="file-image"]');
    const frame = page.locator(".reading-image-frame");
    const scale = page.locator('[data-iori-part="image-scale"]');
    await expect(image).toBeVisible();
    await expect(page.getByText("1200 × 1200", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Zoom out" }).click();
    await expect(frame).toHaveAttribute("data-fit", "false");
    const viewport = (await frame.boundingBox())!;
    const smaller = (await image.boundingBox())!;
    expect(smaller.width).toBeLessThan(viewport.width);
    expect(smaller.height).toBeLessThan(viewport.height);
    expect(
      Math.abs(
        (smaller.x - viewport.x + smaller.width / 2) / viewport.width - 0.5,
      ),
    ).toBeLessThan(0.01);
    expect(
      Math.abs(
        (smaller.y - viewport.y + smaller.height / 2) / viewport.height - 0.5,
      ),
    ).toBeLessThan(0.01);

    // Approach the horizontal overflow threshold, so the wheel zoom also
    // exercises the transition from a centered image to a scrollable image.
    let before = smaller;
    while (before.width < viewport.width * 0.85) {
      const previous = await scale.textContent();
      await page.getByRole("button", { name: "Zoom in" }).click();
      await expect(scale).not.toHaveText(previous!);
      before = (await image.boundingBox())!;
    }
    const cursor = {
      x: viewport.x + viewport.width / 2,
      y: viewport.y + viewport.height * 0.6,
    };
    await page.mouse.move(cursor.x, cursor.y);
    const previous = await scale.textContent();
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await expect(scale).not.toHaveText(previous!);
    const after = (await image.boundingBox())!;
    expect(after.width).toBeGreaterThan(viewport.width);
    expect(
      Math.abs(
        (cursor.x - before.x) / before.width -
          (cursor.x - after.x) / after.width,
      ),
    ).toBeLessThan(0.01);
    expect(
      Math.abs(
        (cursor.y - before.y) / before.height -
          (cursor.y - after.y) / after.height,
      ),
    ).toBeLessThan(0.01);

    // Reach the origin by scrolling, then check the whole top-left corner
    // remains accessible instead of being clipped by negative alignment.
    await page.mouse.wheel(-after.width, -after.height);
    await expect(frame).toHaveJSProperty("scrollLeft", 0);
    await expect(frame).toHaveJSProperty("scrollTop", 0);
    const origin = (await image.boundingBox())!;
    expect(origin.x).toBeGreaterThanOrEqual(viewport.x);
    expect(origin.y).toBeGreaterThanOrEqual(viewport.y);
    await page.mouse.wheel(after.width, after.height);
    await expect(frame).not.toHaveJSProperty("scrollLeft", 0);
    await expect(frame).not.toHaveJSProperty("scrollTop", 0);
  },
);

test(
  "Filesの再読み込みに失敗しても本文を読み続け、再試行できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await openReading(page, app, false, "files");
    await page.getByRole("treeitem", { name: "notes.md" }).click();
    const original = page.getByRole("heading", { name: "Initial notes" });
    await expect(original).toBeVisible();

    await app.faults.fail("files.info");
    await app.files({ "notes.md": "# Updated notes\n" });
    const alert = page
      .getByRole("alert")
      .filter({ hasText: "Could not read this." });
    await expect(alert).toBeVisible();
    await expect(original).toBeVisible();

    await app.faults.clear();
    await alert.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Updated notes" }),
    ).toBeVisible();
    await expect(alert).toBeHidden();
  },
);

test(
  "スマホでFilesの一覧からMarkdownと画像を開く",
  { tag: "@phone" },
  readFiles(true),
);

test("Filesへファイルをアップロードする", { tag: "@desktop" }, upload(false));
test(
  "スマホでFilesへファイルをアップロードする",
  { tag: "@phone" },
  upload(true),
);

test.describe("Filesの転送エラー", () => {
  test.use({ locale: "ja-JP" });

  async function openFiles(page: Page, app: App, isMobile: boolean) {
    await mkdir(join(app.folder, "uploads"));
    await app.request("folders.open", { path: app.folder });
    await app.open(page);
    await page
      .getByRole("button", { name: basename(app.folder), exact: true })
      .click();
    if (isMobile) {
      await page
        .getByRole("navigation", { name: "ワークスペース" })
        .getByRole("button", { name: "Files", exact: true })
        .tap();
    } else {
      await page
        .getByRole("button", { name: "新しいタブ", exact: true })
        .click();
      await page.locator('[data-iori-action="workspace-open-files"]').click();
    }
  }

  async function dismiss(alert: Locator, mobile: boolean) {
    let pickerOpened = false;
    alert.page().once("filechooser", () => {
      pickerOpened = true;
    });
    const close = alert.getByRole("button", { name: "閉じる", exact: true });
    await expect(close).toBeVisible();
    await clickOrTap(close, mobile);
    await expect(alert).toBeHidden();
    expect(pickerOpened).toBe(false);
  }

  async function chooseUpload(page: Page, mobile: boolean) {
    const tree = page.getByRole("tree", { name: "ファイル" });
    await openContextMenu(tree, mobile);
    const chooser = page.waitForEvent("filechooser");
    const upload = page.getByRole("menuitem", {
      name: "ファイルをアップロード…",
    });
    await clickOrTap(upload, mobile);
    return chooser;
  }

  test(
    "フォルダーをドロップしたときは警告に「閉じる」だけを表示する",
    { tag: ["@desktop", "@web-only"] },
    async ({ page, registeredApp: app }) => {
      await openFiles(page, app, false);
      // Use an ASCII path so Chromium's CDP drag event accepts it under LANG=C.
      const dropRoot = await mkdtemp(join(tmpdir(), "iori-drop-"));
      const folder = join(dropRoot, "photos");
      await mkdir(folder, { recursive: true });
      try {
        const target = page.getByRole("treeitem", { name: "uploads" });
        await expect(target).toBeVisible();
        const box = (await target.boundingBox())!;
        // Chromium supplies the directory entry for a drop from the OS.
        const session = await page.context().newCDPSession(page);
        try {
          for (const type of ["dragEnter", "dragOver", "drop"] as const) {
            await session.send("Input.dispatchDragEvent", {
              type,
              x: box.x + box.width / 2,
              y: box.y + box.height / 2,
              data: { items: [], files: [folder], dragOperationsMask: 1 },
            });
          }
        } finally {
          await session.detach();
        }

        const alert = page.getByRole("alert").filter({
          hasText:
            "フォルダーが含まれていたため、アップロードしませんでした。ファイルだけを選んでください。",
        });
        await expect(alert).toBeVisible();
        await expect(alert.getByRole("button")).toHaveText(["閉じる"]);
        await dismiss(alert, false);
      } finally {
        await rm(dropRoot, { recursive: true, force: true });
      }
    },
  );

  test(
    "アップロードに失敗したときは「再試行」と「閉じる」を選べる",
    { tag: ["@desktop", "@phone", "@web-only"] },
    async ({ page, registeredApp: app, isMobile }) => {
      await openFiles(page, app, isMobile);
      await app.faults.fail("files.put.inspect");
      const chooser = await chooseUpload(page, isMobile);
      await chooser.setFiles({
        name: "notes.md",
        mimeType: "text/markdown",
        buffer: Buffer.from("# Notes\n"),
      });
      const alert = page.getByRole("alert").filter({
        hasText: "アップロードできませんでした。",
      });
      await expect(alert.getByRole("button", { name: "再試行" })).toBeVisible();
      await dismiss(alert, isMobile);
    },
  );

  test(
    "一覧の余白から開始したZIPファイルの作成をキャンセルすると保存も中止する",
    { tag: ["@desktop", "@phone", "@web-only"] },
    async ({ page, registeredApp: app, isMobile }, info) => {
      const requests = observeZipRequests(page);
      const saved = await chooseSaveDestination(
        page,
        info.outputPath("work.zip"),
      );
      await app.faults.hold("files.zip.status");
      await openFiles(page, app, isMobile);
      const tree = page.getByRole("tree", { name: "ファイル" });
      await openContextMenu(tree, isMobile);
      const download = page.getByRole("menuitem", {
        name: "ZIPとしてダウンロード…",
      });
      await clickOrTap(download, isMobile);
      await requests.expectRequest("files.zip.status");
      const creating = page.getByText("ZIPファイルを作成中");
      await expect(creating).toBeVisible();
      const cancel = page.getByRole("button", { name: "キャンセル" });
      await clickOrTap(cancel, isMobile);
      await expect(creating).toBeHidden();
      await saved.expectAborted();
      await requests.expectRequest("files.zip.cancel");
      await app.faults.clear();
      await expect(
        page.getByRole("complementary").getByRole("alert"),
      ).toHaveCount(0);
    },
  );

  test(
    "一覧上端から開始したZIPの作成に失敗したときは閉じるか保存先の選択から再試行できる",
    { tag: ["@desktop", "@phone", "@web-only"] },
    async ({ page, registeredApp: app, isMobile }, info) => {
      const saved = await chooseSaveDestination(
        page,
        info.outputPath("work.zip"),
      );
      await app.faults.fail("files.zip.status");
      await openFiles(page, app, isMobile);
      const start = async () => {
        const more = page
          .locator('[data-iori-part="files-list-header"]')
          .getByRole("button", {
            name: "その他の操作",
            exact: true,
          });
        await clickOrTap(more, isMobile);
        const download = page.getByRole("menuitem", {
          name: "ZIPとしてダウンロード…",
        });
        await clickOrTap(download, isMobile);
      };
      const error = page
        .getByRole("alert")
        .filter({ hasText: "ZIPファイルを作成できませんでした。" });
      await start();
      await dismiss(error, isMobile);
      await start();
      await expect(error).toBeVisible();
      await app.faults.clear();
      const retry = error.getByRole("button", { name: "再試行" });
      await clickOrTap(retry, isMobile);
      const name = basename(app.folder) + ".zip";
      await saved.expectNames([name, name, name]);
      await expect(page.getByText("保存済み")).toBeVisible();
      await expect(error).toBeHidden();
    },
  );
});

test(
  "フォルダーのZIPに階層と未追跡ファイルを含め、除外項目とシンボリックリンクを含めない",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app, isMobile }, info) => {
    await repository(app.folder);
    const folder = "quarterly-reports-and-attachments-2026-09";
    const name = folder + ".zip";
    await mkdir(join(app.folder, folder, ".git"), { recursive: true });
    await mkdir(join(app.folder, folder, "notes"));
    await app.files({
      [folder + "/.git/config"]: "private",
      [folder + "/local.txt"]: "excluded",
      [folder + "/notes/概要.md"]: "# レポート\n",
      [folder + "/untracked.txt"]: "new file",
    });
    await symlink("notes", join(app.folder, folder, "latest"));
    await app.request("workspace.files.set", {
      path: app.folder,
      exclude: { [folder + "/local.txt"]: true },
    });
    const saved = await chooseSaveDestination(page, info.outputPath(name));
    await openReading(page, app, isMobile, "files");
    const target = page.getByRole("treeitem", { name: folder, exact: true });
    await openContextMenu(target, isMobile);
    const download = page.getByRole("menuitem", { name: "Download as ZIP…" });
    await clickOrTap(download, isMobile);
    await saved.expectNames([name]);
    const bytes = await saved.contents();
    const { ZipReader, Uint8ArrayReader, TextWriter } = createRequire(
      new URL("../../apps/host/package.json", import.meta.url),
    )(
      "@zip.js/zip.js",
    ) as typeof import("../../apps/host/node_modules/@zip.js/zip.js/index.js");
    const zip = new ZipReader(new Uint8ArrayReader(bytes), {
      useWebWorkers: false,
    });
    const files: Record<string, string> = {};
    const entries = await zip.getEntries();
    for (const entry of entries.filter((item) => !item.directory)) {
      files[entry.filename] = await entry.getData(new TextWriter());
    }
    await zip.close();
    expect(files).toEqual({
      [folder + "/notes/概要.md"]: "# レポート\n",
      [folder + "/untracked.txt"]: "new file",
    });
    const status = page.getByRole("status").filter({ hasText: "Saved" });
    await expect(status).toBeVisible();
    await clickOrTap(status.getByRole("button", { name: "Close" }), isMobile);
    await expect(status).toBeHidden();
  },
);

test(
  "ZIPの保存先の選択をキャンセルしたときはHostへ作成を要求しない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const requests = observeZipRequests(page);
    const saved = await chooseSaveDestination(page, null);
    await openReading(page, app, false, "files");
    const more = page.getByRole("button", {
      name: "More actions",
      exact: true,
    });
    const download = page.getByRole("menuitem", { name: "Download as ZIP…" });
    await more.click();
    await download.click();
    await saved.expectNames([basename(app.folder) + ".zip"]);
    await expect(download).toBeHidden();
    await more.click();
    await expect(download).toBeEnabled();
    expect(requests.methods).not.toContain("files.zip.begin");
  },
);

test(
  "フォルダーへのシンボリックリンクではZIPのダウンロードを表示しない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await mkdir(join(app.folder, "reports"));
    await symlink("reports", join(app.folder, "latest"));
    await openReading(page, app, false, "files");
    await page
      .getByRole("treeitem", { name: "latest" })
      .click({ button: "right" });
    await expect(
      page.getByRole("menuitem", { name: "Upload files…" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Download as ZIP…" }),
    ).toHaveCount(0);
  },
);

test(
  "Filesからブラウザの保存APIへ渡した内容を保存先で読む（OSダイアログは対象外）",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }, info) => {
    await repository(app.folder);
    const saved = await chooseSaveDestination(
      page,
      info.outputPath("download", "notes.md"),
    );
    await openReading(page, app, false, "files");
    await page
      .getByRole("treeitem", { name: "notes.md", exact: true })
      .click({ button: "right" });
    await page
      .getByRole("menuitem", { name: "Download…", exact: true })
      .click();
    expect((await saved.contents()).toString()).toBe("# Initial notes\n");
  },
);

test(
  "Filesのファイルタブをキーボードで移動して閉じる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await writeFile(join(app.folder, "alpha.txt"), "Alpha content\n");
    await writeFile(join(app.folder, "beta.txt"), "Beta content\n");
    await openReading(page, app, false, "files");

    await page.getByRole("treeitem", { name: "notes.md", exact: true }).click();
    await page
      .getByRole("treeitem", { name: "alpha.txt", exact: true })
      .click();
    await page.getByRole("treeitem", { name: "beta.txt", exact: true }).click();

    const tabs = page.locator('[data-iori-part="file-tabs"]');
    const notesTab = tabs.locator('[data-iori-tab="notes.md"]');
    const alphaTab = tabs.locator('[data-iori-tab="alpha.txt"]');
    const betaTab = tabs.locator('[data-iori-tab="beta.txt"]');

    await expect(betaTab).toHaveAttribute("role", "tab");
    await expect(betaTab).toHaveAttribute("aria-selected", "true");
    await expect(betaTab).toHaveAttribute("tabindex", "0");
    await expect(betaTab.locator("button")).toHaveCount(0);
    await expect(notesTab).toHaveAttribute("aria-selected", "false");
    await expect(notesTab).toHaveAttribute("tabindex", "-1");
    await expect(alphaTab).toHaveAttribute("aria-selected", "false");
    await expect(alphaTab).toHaveAttribute("tabindex", "-1");

    await betaTab.focus();
    await expect(betaTab).toBeFocused();

    await page.keyboard.press("Home");
    await expect(notesTab).toBeFocused();
    await expect(notesTab).toHaveAttribute("aria-selected", "true");
    await expect(notesTab).toHaveAttribute("tabindex", "0");
    await expect(
      page.getByRole("heading", { name: "Initial notes" }),
    ).toBeVisible();

    await page.keyboard.press("ArrowRight");
    await expect(alphaTab).toBeFocused();
    await expect(alphaTab).toHaveAttribute("aria-selected", "true");
    await expect(alphaTab).toHaveAttribute("tabindex", "0");
    await expect(page.getByText("Alpha content")).toBeVisible();

    await page.keyboard.press("End");
    await expect(betaTab).toBeFocused();
    await expect(betaTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Beta content")).toBeVisible();

    await page.keyboard.press("ArrowLeft");
    await expect(alphaTab).toBeFocused();
    await expect(alphaTab).toHaveAttribute("aria-selected", "true");

    await page.keyboard.press("Delete");
    await expect(alphaTab).toHaveCount(0);
    await expect(betaTab).toBeFocused();
    await expect(betaTab).toHaveAttribute("aria-selected", "true");
  },
);

test(
  "Filesのツールバーと右クリックメニューで作成・複製・名前変更・削除し、Git差分へ移れる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await writeFile(join(app.folder, "notes.md"), "# Changed notes\n");
    await openReading(page, app, false, "files");

    await clickFilesAction(page, "New file…");
    await expect(page.getByRole("dialog", { name: "New file" })).toContainText(
      app.folder,
    );
    await page
      .locator('[data-iori-field="file-create-name"]')
      .fill("sub/created.txt");
    await page.locator('[data-iori-action="file-create-confirm"]').click();
    await expect(
      page.locator('[data-iori-tab="sub/created.txt"]'),
    ).toBeVisible();
    await expect(
      page.getByRole("treeitem", { name: "created.txt", exact: true }),
    ).toBeVisible();

    await page
      .getByRole("treeitem", { name: "created.txt", exact: true })
      .click({ button: "right" });
    await page.locator('[data-iori-action="files-duplicate"]').click();
    await expect(
      page.getByRole("treeitem", { name: "created copy.txt", exact: true }),
    ).toBeVisible();

    await page
      .getByRole("treeitem", { name: "created copy.txt", exact: true })
      .click();
    await expect(
      page.locator('[data-iori-tab="sub/created copy.txt"]'),
    ).toBeVisible();

    await page
      .getByRole("treeitem", { name: "created copy.txt", exact: true })
      .click({ button: "right" });
    await page.locator('[data-iori-action="files-rename"]').click();
    const rename = page.locator('[data-iori-field="file-rename-name"]');
    await expect(rename).toHaveJSProperty(
      "selectionEnd",
      "created copy".length,
    );
    await rename.fill("renamed.txt");
    await page.locator('[data-iori-action="file-rename-confirm"]').click();
    await expect(
      page.getByRole("treeitem", { name: "renamed.txt", exact: true }),
    ).toBeVisible();
    await expect(
      page.locator('[data-iori-tab="sub/renamed.txt"]'),
    ).toBeVisible();

    await page
      .getByRole("treeitem", { name: "renamed.txt", exact: true })
      .click({ button: "right" });
    await page.locator('[data-iori-action="files-delete"]').click();
    const deleteDialog = page.locator('[data-iori-dialog="file-delete"]');
    await expect(deleteDialog).toBeVisible();
    await expect(
      deleteDialog.getByRole("button", { name: "Cancel", exact: true }),
    ).toBeFocused();
    await deleteDialog
      .locator('[data-iori-action="file-delete-confirm"]')
      .click();
    await expect(
      page.getByRole("treeitem", { name: "renamed.txt", exact: true }),
    ).toHaveCount(0);
    await expect(page.locator('[data-iori-tab="sub/renamed.txt"]')).toHaveCount(
      0,
    );

    await page
      .getByRole("treeitem", { name: "sub", exact: true })
      .click({ button: "right" });
    await page.locator('[data-iori-action="files-rename"]').click();
    await page.locator('[data-iori-field="file-rename-name"]').fill("sub2");
    await page.locator('[data-iori-action="file-rename-confirm"]').click();
    await expect(
      page.getByRole("treeitem", { name: "sub2", exact: true }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(
      page.getByRole("treeitem", { name: "created.txt", exact: true }),
    ).toBeVisible();
    await expect(
      page.locator('[data-iori-tab="sub2/created.txt"]'),
    ).toBeVisible();

    await page
      .getByRole("treeitem", { name: "notes.md", exact: true })
      .click({ button: "right" });
    await page.locator('[data-iori-action="files-open-diff"]').click();
    await expect(page.locator('[data-iori-view="git"]')).toBeVisible();
    await expect(
      page.locator(
        '[data-iori-part="git-diff-file"][aria-current="true"] [data-iori-action="git-detail-path"]',
      ),
    ).toContainText("notes.md");
  },
);

test(
  "Ctrl+Pのクイックオープンからファイルを選んでFilesタブで開く",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await mkdir(join(app.folder, "nested"));
    await writeFile(
      join(app.folder, "nested", "quick.txt"),
      "Quick open body\n",
    );
    await openReading(page, app, false, "files");

    await page.keyboard.press("Control+p");
    const dialog = page.locator('[data-iori-view="quick-open"]');
    await expect(dialog).toBeVisible();
    await dialog
      .locator('[data-iori-field="quick-open-input"]')
      .fill("nested/quick");
    await dialog.locator('[data-iori-file="nested/quick.txt"]').click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Quick open body")).toBeVisible();
  },
);

test(
  "Filesで空ファイルと通常テキストを編集して自動保存し、外部変更の競合で上書きと再読み込みを選べる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await openReading(page, app, false, "files");

    await clickFilesAction(page, "New file…");
    await page
      .locator('[data-iori-field="file-create-name"]')
      .fill("draft.txt");
    await page.locator('[data-iori-action="file-create-confirm"]').click();

    const editor = page.locator('[data-iori-view="file-editor"]');
    const content = editor.locator(".cm-content");
    await expect(content).toBeVisible();
    await content.click();
    await page.keyboard.type("First line");
    await expect(editor).toHaveAttribute("data-iori-dirty", "true");
    await expect(editor).toHaveAttribute("data-iori-dirty", "false");
    expect(await readFile(join(app.folder, "draft.txt"), "utf8")).toBe(
      "First line",
    );

    const rest = "\n" + "Other line\n".repeat(100) + "Last line";
    await app.files({ "draft.txt": "From agent" + rest });
    await expect(content).toContainText("From agent");
    await content.click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("End");
    await page.keyboard.type(" + local");
    await app.files({
      "draft.txt": "External update" + rest + " updated",
    });
    const conflictBar = page.locator('[data-iori-part="file-conflict-bar"]');
    await expect(conflictBar).toBeVisible();

    await conflictBar.getByRole("button", { name: "Show diff" }).click();
    const diff = page.getByRole("dialog", { name: "Show diff" });
    await expect(diff).toContainText("External update");
    await expect(diff.getByText("From agent + local")).toBeInViewport();
    const lastChange = diff.getByText("Last line updated");
    await expect(lastChange).toBeVisible();
    await lastChange.scrollIntoViewIfNeeded();
    await expect(lastChange).toBeInViewport();
    await app.files({
      "another.txt": "Another change",
      "draft.txt": "New version",
    });
    await expect(
      page.getByRole("treeitem", { name: "another.txt", includeHidden: true }),
    ).toBeVisible();
    await expect(lastChange).toBeInViewport();
    await page.keyboard.press("Escape");
    await conflictBar
      .locator('[data-iori-action="file-conflict-overwrite"]')
      .click();
    await expect(conflictBar).toBeHidden();
    await expect(editor).toHaveAttribute("data-iori-dirty", "false");
    expect(await readFile(join(app.folder, "draft.txt"), "utf8")).toBe(
      "From agent + local" + rest,
    );

    await content.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" discard");
    await app.files({ "draft.txt": "Reloaded from disk" });
    await expect(conflictBar).toBeVisible();

    await conflictBar
      .locator('[data-iori-action="file-conflict-reload"]')
      .click();
    await expect(conflictBar).toBeHidden();
    await expect(content).toContainText("Reloaded from disk");
  },
);

test(
  "Ctrl+Shift+Fとフォルダーメニューからワークスペース全文検索して該当行へ移動する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await mkdir(join(app.folder, "sub"));
    await writeFile(join(app.folder, "alpha.txt"), "one\ntwo\nneedle alpha\n");
    await writeFile(
      join(app.folder, "sub", "beta.txt"),
      "first\nsecond\nthird\n" + "文".repeat(400) + "needle beta\n",
    );
    await openReading(page, app, false, "files");

    await page.keyboard.press("Control+Shift+f");
    const searchPane = page.locator('[data-iori-view="workspace-search"]');
    await expect(searchPane).toBeVisible();
    await searchPane
      .locator('[data-iori-field="workspace-search-input"]')
      .fill("needle");
    const betaMatch = searchPane.locator(
      '[data-iori-action="workspace-search-match"][data-iori-file="sub/beta.txt"]',
    );
    await expect(betaMatch).toBeVisible();
    await expect(betaMatch.locator("mark")).toBeInViewport({ ratio: 1 });
    await expect(
      searchPane.locator(
        '[data-iori-action="workspace-search-match"][data-iori-file="alpha.txt"]',
      ),
    ).toBeVisible();
    await betaMatch.click();
    await expect(page.locator('[data-iori-tab="sub/beta.txt"]')).toBeVisible();
    await expect(
      page.locator(
        '[data-iori-view="file-editor"] [data-iori-line="4"][data-selected="true"]',
      ),
    ).toContainText("needle beta");

    await searchPane
      .locator('[data-iori-action="workspace-search-close"]')
      .click();
    await expect(searchPane).toBeHidden();

    await page
      .getByRole("treeitem", { name: "sub", exact: true })
      .click({ button: "right" });
    await page.locator('[data-iori-action="files-find-in-folder"]').click();
    await expect(searchPane).toBeVisible();
    await searchPane
      .locator('[data-iori-field="workspace-search-input"]')
      .fill("needle");
    await expect(betaMatch).toBeVisible();
    await expect(
      searchPane.locator(
        '[data-iori-action="workspace-search-match"][data-iori-file="alpha.txt"]',
      ),
    ).toHaveCount(0);
  },
);

test(
  "保存の応答待ちの間に入力を続けても外部変更の競合を表示しない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await openReading(page, app, false, "files");
    await clickFilesAction(page, "New file…");
    await page.locator('[data-iori-field="file-create-name"]').fill("d.txt");
    await page.locator('[data-iori-action="file-create-confirm"]').click();
    const editor = page.locator('[data-iori-view="file-editor"]');
    const content = editor.locator(".cm-content");
    await content.click();
    await page.keyboard.type("one");
    await expect(editor).toHaveAttribute("data-iori-dirty", "false");

    await app.faults.hold("files.write");
    await page.keyboard.type(" two");
    await expect(
      page.locator('[data-iori-part="file-edit-status"]'),
    ).toBeVisible();
    await page.keyboard.type(" three");
    await app.faults.clear();
    await expect(
      page.locator('[data-iori-part="file-edit-status"]'),
    ).toBeHidden();
    await expect(
      page.locator('[data-iori-part="file-conflict-bar"]'),
    ).toBeHidden();
    await expect(editor).toHaveAttribute("data-iori-dirty", "false");
    expect(await readFile(join(app.folder, "d.txt"), "utf8")).toBe(
      "one two three",
    );
  },
);

test(
  "スマホでFilesのテキストを閲覧から編集へ切り替えて保存する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await writeFile(join(app.folder, "mobile.txt"), "Start");
    await openReading(page, app, true, "files");

    await page
      .getByRole("treeitem", { name: "mobile.txt", exact: true })
      .click();
    const editor = page.locator('[data-iori-view="file-editor"]');
    await expect(editor).toHaveAttribute("data-iori-editing", "false");

    const toggleEdit = page.locator('[data-iori-action="file-toggle-edit"]');
    await toggleEdit.click();
    await expect(editor).toHaveAttribute("data-iori-editing", "true");
    await editor.locator(".cm-content").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" edited");
    await toggleEdit.click();
    await expect(editor).toHaveAttribute("data-iori-editing", "false");
    await expect(editor).toHaveAttribute("data-iori-dirty", "false");
    expect(await readFile(join(app.folder, "mobile.txt"), "utf8")).toBe(
      "Start edited",
    );
    await toggleEdit.tap();
    await editor.locator(".cm-content").tap();
    await page.keyboard.press("End");
    await page.keyboard.type(" again");
    await page.getByRole("button", { name: "Back to list" }).tap();
    await expect(page.locator('[data-iori-view="mobile-list"]')).toBeVisible();
    expect(await readFile(join(app.folder, "mobile.txt"), "utf8")).toBe(
      "Start edited again",
    );
  },
);

test(
  "ファイルを開いた直後にCtrl+Zを押しても内容が消えず編集後のUndoとCtrl+Shift+ZのRedoができる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await writeFile(join(app.folder, "ignore.txt"), "node_modules/\ndist/\n");
    await openReading(page, app, false, "files");

    await page
      .getByRole("treeitem", { name: "ignore.txt", exact: true })
      .click();
    const editor = page.locator('[data-iori-view="file-editor"]');
    const content = editor.locator(".cm-content");
    await expect(content).toContainText("node_modules/");

    // Pressing Ctrl+Z immediately after opening must NOT undo the initial file load.
    await content.click();
    await page.keyboard.press("Control+z");
    await expect(content).toContainText("node_modules/");
    await expect(content).toContainText("dist/");
    await expect(editor).toHaveAttribute("data-iori-dirty", "false");

    // Editing, undoing with Ctrl+Z, and redoing with Ctrl+Shift+Z all work.
    await page.keyboard.press("Control+End");
    await page.keyboard.type("build/");
    await expect(content).toContainText("build/");
    await page.keyboard.press("Control+z");
    await expect(content).not.toContainText("build/");
    await expect(content).toContainText("node_modules/");
    await page.keyboard.press("Control+Shift+z");
    await expect(content).toContainText("build/");
    await expect(editor).toHaveAttribute("data-iori-dirty", "false");
    expect(await readFile(join(app.folder, "ignore.txt"), "utf8")).toBe(
      "node_modules/\ndist/\nbuild/",
    );
  },
);

test(
  "Markdownの<picture>と<img>タグがローカル画像として表示される",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await writeFile(
      join(app.folder, "picture-demo.md"),
      [
        "# Picture demo",
        "",
        "<picture>",
        '  <source media="(prefers-color-scheme: dark)" srcset="image.png">',
        '  <source media="(prefers-color-scheme: light)" srcset="image.png">',
        '  <img alt="Hero preview" src="image.png">',
        "</picture>",
        "",
        "<p>",
        "  <picture>",
        '    <source media="(prefers-color-scheme: dark)" srcset="image.png">',
        '    <img alt="Mobile preview" src="image.png" width="320">',
        "  </picture>",
        "</p>",
      ].join("\n"),
    );
    await openReading(page, app, false, "files");
    await page
      .getByRole("treeitem", { name: "picture-demo.md", exact: true })
      .click();
    const markdown = page.locator('[data-iori-scroll="file-markdown"]');
    await expect(markdown).toContainText("Picture demo");
    const heroImg = markdown.locator('img[alt="Hero preview"]');
    await expect(heroImg).toBeVisible();
    await expect(heroImg).toHaveAttribute("src", /^blob:/u);
    const mobileImg = markdown.locator('img[alt="Mobile preview"]');
    await expect(mobileImg).toBeVisible();
    await expect(mobileImg).toHaveAttribute("width", "320");
    await expect(markdown).not.toContainText("<picture>");
  },
);

test(
  "FilesからTerminalへパスを送信すると送信先のTerminalへ入力フォーカスが移る",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const cliList = await app.request("cli.list", {});
    const launched = await app.request("cli.launch", {
      cwd: app.folder,
      cliId: cliList.clis[0]!.id,
    });
    await openReading(page, app, false, "files");
    await page
      .getByRole("treeitem", { name: "notes.md", exact: true })
      .click({ button: "right" });
    await page.locator('[data-iori-action="files-send-to-terminal"]').click();

    const terminal = visibleTerminal(page);
    await expect(terminal).toHaveAttribute(
      "data-iori-terminal-id",
      launched.terminal.id,
    );
    await expect(terminal).toHaveAttribute("data-iori-stream-state", "ready");
    await expect(terminal.locator(".xterm-helper-textarea")).toBeFocused();
    // Keyboard input goes straight into the Terminal without clicking it first.
    await page.keyboard.press("Enter");
    await app.terminalText(launched.terminal.id, /ACTOR_INPUT:.*notes\.md/u);
  },
);

test(
  "Filesの本文内で検索・置換を開きTab移動・すべて置換・Escで閉じる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await writeFile(
      join(app.folder, "search.txt"),
      "alpha one\nbeta two\nalpha three\n",
    );
    await openReading(page, app, false, "files");

    await page
      .getByRole("treeitem", { name: "search.txt", exact: true })
      .click();
    const editor = page.locator('[data-iori-view="file-editor"]');
    const content = editor.locator(".cm-content");
    await expect(content).toContainText("alpha one");

    await content.click();
    await page.keyboard.press("Control+f");

    const findPanel = editor.locator('[data-iori-view="editor-find"]');
    const findInput = findPanel.locator(
      '[data-iori-field="editor-find-query"]',
    );
    await expect(findPanel).toBeVisible();
    await expect(findPanel).toHaveAttribute("data-iori-replace-open", "false");
    await expect(findInput).toHaveAttribute("autocomplete", "off");
    await expect(findInput).toBeFocused();

    await findInput.fill("alpha");
    const count = findPanel.locator('[data-iori-part="editor-find-count"]');
    await expect(count).toBeVisible();
    await expect(count).toHaveText(/^(?:\?|1|2) \/ 2$/u);

    await page.keyboard.press("Control+h");
    const replaceInput = findPanel.locator(
      '[data-iori-field="editor-replace-query"]',
    );
    await expect(findPanel).toHaveAttribute("data-iori-replace-open", "true");
    await expect(replaceInput).toBeVisible();
    await expect(replaceInput).toBeFocused();

    await findInput.focus();
    await expect(findInput).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(replaceInput).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(findInput).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(replaceInput).toBeFocused();

    await replaceInput.fill("omega");
    await findPanel.locator('[data-iori-action="editor-replace-all"]').click();
    await expect(content).toContainText("omega one");
    await expect(content).toContainText("omega three");
    await expect(content).not.toContainText("alpha");
    await expect(count).toHaveText("No matches");

    await page.keyboard.press("Escape");
    await expect(findPanel).toBeHidden();
  },
);

test(
  "Filesのタブバーがはみ出してもネイティブスクロールバーを出さず縦ホイールで横スクロールできる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const names = Array.from(
      { length: 10 },
      (_, index) =>
        `tab-overflow-${String(index + 1).padStart(2, "0")}-example.txt`,
    );
    await Promise.all(
      names.map((name) =>
        writeFile(join(app.folder, name), `Content of ${name}\n`),
      ),
    );
    await openReading(page, app, false, "files");
    for (const name of names) {
      await page.getByRole("treeitem", { name, exact: true }).click();
    }
    await page.getByRole("treeitem", { name: names[0]!, exact: true }).click();

    const fileTabs = page.locator('[data-iori-part="file-tabs"]');
    const strip = fileTabs.getByRole("tablist");
    await expect(
      fileTabs.locator('[data-iori-part="tab-scrollbar"]'),
    ).toBeAttached();
    const box = (await strip.boundingBox())!;
    await expect(strip).toHaveCSS("scrollbar-width", "none");
    await expect(strip).toHaveJSProperty(
      "clientHeight",
      Math.round(box.height),
    );
    await expect(strip).toHaveJSProperty("scrollLeft", 0);

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 240);
    await expect(strip).not.toHaveJSProperty("scrollLeft", 0);

    await page.mouse.wheel(0, -480);
    await expect(strip).toHaveJSProperty("scrollLeft", 0);
  },
);

test(
  "Filesで1行の長いJSONを開いて検索・置換展開しても1行目とヒットが検索パネルに重ならず閉じると元に戻る",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await page.emulateMedia({ colorScheme: "dark" });
    const longJson = JSON.stringify({
      prefix: "x".repeat(400),
      targetKey: "found_value",
      suffix: "y".repeat(400),
    });
    await writeFile(join(app.folder, "model.json"), longJson + "\n");
    await openReading(page, app, false, "files");

    await page
      .getByRole("treeitem", { name: "model.json", exact: true })
      .click();
    const editor = page.locator('[data-iori-view="file-editor"]');
    const firstLine = editor.locator('[data-iori-line="1"]');
    await expect(firstLine).toBeVisible();
    const initialLineBox = (await firstLine.boundingBox())!;

    await firstLine.click();
    await page.keyboard.press("Control+f");

    const findPanel = editor.locator('[data-iori-view="editor-find"]');
    const findInput = findPanel.locator(
      '[data-iori-field="editor-find-query"]',
    );
    await expect(findPanel).toBeVisible();
    await findInput.fill("targetKey");
    await page.keyboard.press("Enter");

    const scroller = editor.locator(".cm-scroller");
    const selectedMatch = editor.locator(".cm-searchMatch-selected");
    await expect(selectedMatch).toBeVisible();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    const contrast = await textContrast(selectedMatch);
    expect(contrast).toBeGreaterThanOrEqual(4.5);
    await expect(scroller).not.toHaveJSProperty("scrollLeft", 0);

    const panelBox = (await findPanel.boundingBox())!;
    const lineBox = (await firstLine.boundingBox())!;
    const matchBox = (await selectedMatch.boundingBox())!;
    expect(lineBox.y).toBeGreaterThanOrEqual(panelBox.y + panelBox.height);
    expect(matchBox.y).toBeGreaterThanOrEqual(panelBox.y + panelBox.height);

    await page.keyboard.press("Control+h");
    await expect(findPanel).toHaveAttribute("data-iori-replace-open", "true");
    // The mounted input is already visible to layout while its row is clipped.
    await expect(
      findPanel.locator('[data-iori-field="editor-replace-query"]'),
    ).toBeInViewport({ ratio: 1 });

    const expandedPanelBox = (await findPanel.boundingBox())!;
    const expandedLineBox = (await firstLine.boundingBox())!;
    const expandedMatchBox = (await selectedMatch.boundingBox())!;
    expect(expandedPanelBox.height).toBeGreaterThan(panelBox.height);
    expect(expandedLineBox.y).toBeGreaterThanOrEqual(
      expandedPanelBox.y + expandedPanelBox.height,
    );
    expect(expandedMatchBox.y).toBeGreaterThanOrEqual(
      expandedPanelBox.y + expandedPanelBox.height,
    );

    await page.keyboard.press("Escape");
    await expect(findPanel).toBeHidden();
    const closedLineBox = (await firstLine.boundingBox())!;
    expect(Math.abs(closedLineBox.y - initialLineBox.y)).toBeLessThanOrEqual(1);
  },
);

test(
  "Filesの読み取り専用表示で長い1行ファイルを検索しても1行目とヒットが検索バーに重ならず閉じると元に戻る",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const hugeJson = JSON.stringify({
      pad: "a".repeat(21_000),
      targetNeedle: "found_needle",
      tail: "z".repeat(200),
    });
    await writeFile(join(app.folder, "huge-line.json"), hugeJson + "\n");
    await openReading(page, app, false, "files");

    await page
      .getByRole("treeitem", { name: "huge-line.json", exact: true })
      .click();
    await expect(
      page.locator('[data-iori-part="file-readonly-notice"]'),
    ).toBeVisible();

    const filesView = page.locator('[data-iori-view="files"]');
    const firstRow = filesView.locator('[data-iori-row="0"]');
    await expect(firstRow).toBeVisible();
    const initialRowBox = (await firstRow.boundingBox())!;

    await firstRow.click();
    await page.keyboard.press("Control+f");

    const findBar = filesView.locator('[data-iori-part="find"]');
    const findInput = findBar.locator('[data-iori-field="find-query"]');
    await expect(findBar).toBeVisible();
    await findInput.fill("targetNeedle");
    await page.keyboard.press("Enter");

    const selectedMatch = filesView.locator(
      '[data-iori-part="search-current"]',
    );
    await expect(selectedMatch).toBeVisible();

    const barBox = (await findBar.boundingBox())!;
    const rowBox = (await firstRow.boundingBox())!;
    const matchBox = (await selectedMatch.boundingBox())!;
    expect(rowBox.y).toBeGreaterThanOrEqual(barBox.y + barBox.height);
    expect(matchBox.y).toBeGreaterThanOrEqual(barBox.y + barBox.height);

    await page.keyboard.press("Escape");
    await expect(findBar).toBeHidden();
    const closedRowBox = (await firstRow.boundingBox())!;
    expect(Math.abs(closedRowBox.y - initialRowBox.y)).toBeLessThanOrEqual(1);
  },
);

test(
  "PCのFilesで短いブランチ名の横に作成・並べ替え・検索を直接表示する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const feature = "feature/search-by-file-name";
    git(app.folder, "worktree", "add", "-b", feature, app.folder + "-feature");
    await page.setViewportSize({ width: 1640, height: 900 });
    await app.open(page);
    await openFolder(page, app, false);
    await page.getByRole("button", { name: feature, exact: true }).click();
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-files"]').click();
    const header = page.locator('[data-iori-part="files-list-header"]');
    await expect(header.getByRole("button", { name: "Sort" })).toBeVisible();
    await expect(
      header.getByRole("button", { name: "Collapse all" }),
    ).toBeHidden();
    await header.getByRole("button", { name: feature }).click();
    await page.getByRole("menuitemradio", { name: "main" }).click();
    for (const name of [
      "main",
      "New file…",
      "New folder…",
      "Sort",
      "Reload",
      "Collapse all",
      "Filter by file name",
      "Search in workspace",
    ])
      await expect(
        header.getByRole("button", { name, exact: true }),
      ).toBeInViewport({ ratio: 1 });
  },
);

test(
  "PCの分割ペインでブランチ名を読み、幅に合わせてFilesの操作をメニューから開ける",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const branch = "feature/workspace-status";
    git(app.folder, "branch", "-m", branch);
    await page.setViewportSize({ width: 2560, height: 1440 });
    await openReading(page, app, false, "files");
    const header = page.locator('[data-iori-part="files-list-header"]');
    const button = (name: string) =>
      header.getByRole("button", { name, exact: true });
    const label = button(branch).locator("[data-iori-full-name]");
    await expect(button("New file…")).toBeVisible();
    await page
      .getByRole("button", { name: "Split right", exact: true })
      .click();
    await expect(button("Collapse all")).toBeHidden();
    await expect(button("New file…")).toBeInViewport({ ratio: 1 });
    await expect(button("New folder…")).toBeInViewport({ ratio: 1 });
    await expect(label).toHaveText(branch);
    await expect(button("Filter by file name")).toBeInViewport({ ratio: 1 });
    await expect(button("Search in workspace")).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 880, height: 900 });
    await expect(button("New file…")).toBeHidden();
    await expect(button("Filter by file name")).toBeHidden();
    await expect(button("Search in workspace")).toBeInViewport({ ratio: 1 });
    await expect(label).toHaveText(branch);
    await page.setViewportSize({ width: 800, height: 900 });
    await expect(button("Search in workspace")).toBeHidden();
    await expect(label).toHaveText(branch);
    await button("More actions").click();
    await expect(
      page.getByRole("menuitem", { name: "Search in workspace" }),
    ).toBeVisible();
    await page.getByRole("menuitem", { name: "Filter by file name" }).click();
    await expect(
      page.getByRole("textbox", { name: "Filter by file name" }),
    ).toBeFocused();
    await button("More actions").click();
    await page.getByRole("menuitem", { name: "Search in workspace" }).click();
    await expect(
      page.getByRole("textbox", { name: "Search in workspace" }),
    ).toBeFocused();
  },
);

test(
  "スマホでファイルツリーへ戻り、タブと開いているファイル一覧から本文を切り替える",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.files({ "alpha.txt": "First note", "beta.txt": "Second note" });
    await openReading(page, app, true, "files");
    const back = page.getByRole("button", { name: "Back to file tree" });
    const first = page.getByRole("tab", { name: "alpha.txt", exact: true });
    const second = page.getByRole("tab", { name: "beta.txt", exact: true });
    await page.getByRole("treeitem", { name: "alpha.txt" }).tap();
    await expect(first).toHaveAttribute("aria-selected", "true");
    await back.tap();
    await page.getByRole("treeitem", { name: "beta.txt" }).tap();
    await expect(second).toHaveAttribute("aria-selected", "true");
    await first.tap();
    await expect(page.getByText("First note", { exact: true })).toBeVisible();
    const open = page.getByRole("button", { name: /^Open files/ });
    const files = page.getByRole("dialog", { name: "Open files" });
    await open.tap();
    await files.getByRole("button", { name: "beta.txt", exact: true }).tap();
    await expect(second).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Second note", { exact: true })).toBeVisible();
    await back.tap();
    await open.tap();
    await files.getByRole("button", { name: "Close beta.txt" }).tap();
    await files.getByRole("button", { name: "alpha.txt", exact: true }).tap();
    await expect(second).toHaveCount(0);
    await expect(first).toHaveAttribute("aria-selected", "true");
  },
);

test(
  "スマホで保存できない編集を残して一覧へ戻るときはキャンセルか破棄を選べる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.files({ "note.txt": "Original" });
    await openReading(page, app, true, "files");
    await page.getByRole("treeitem", { name: "note.txt", exact: true }).tap();
    await app.faults.fail("files.write");
    await page.getByRole("button", { name: "Edit", exact: true }).tap();
    const content = page.locator('[data-iori-view="file-editor"] .cm-content');
    await content.tap();
    await page.keyboard.press("End");
    await page.keyboard.type(" changed");

    const back = page.getByRole("button", {
      name: "Back to list",
      exact: true,
    });
    const dialog = page.getByRole("dialog", { name: "Save changes?" });
    await back.tap();
    await expect(dialog.getByText("note.txt", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).tap();
    await expect(content).toContainText("Original changed");
    await app.back(page);
    await expect(
      page.getByRole("treeitem", { name: "note.txt" }),
    ).toBeVisible();
    await app.back(page);
    await expect(
      page.locator('[data-iori-view="workspace-start"]'),
    ).toBeVisible();
    await app.back(page);
    await dialog.getByRole("button", { name: "Cancel" }).tap();
    await expect(content).toBeVisible();
    await expect(content).toContainText("Original changed");
    await back.tap();
    await dialog.getByRole("button", { name: "Don't save" }).tap();
    await expect(page.locator('[data-iori-view="mobile-list"]')).toBeVisible();
    expect(await readFile(join(app.folder, "note.txt"), "utf8")).toBe(
      "Original",
    );
  },
);

test(
  "スマホで保存できないままツリーから別のファイルを開くと確認に元のパスを示す",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await mkdir(join(app.folder, "drafts"));
    await app.files({ "drafts/note.txt": "Original", "note.txt": "Other" });
    await openReading(page, app, true, "files");
    await page.getByRole("treeitem", { name: "drafts", exact: true }).tap();
    await page
      .getByRole("treeitem", { name: "drafts/note.txt", exact: true })
      .tap();
    await expect(
      page.getByRole("tab", { name: "drafts/note.txt" }),
    ).toBeVisible();
    await app.faults.fail("files.write");
    await page.getByRole("button", { name: "Edit", exact: true }).tap();
    const content = page.locator('[data-iori-view="file-editor"] .cm-content');
    await content.tap();
    await page.keyboard.press("End");
    await page.keyboard.type(" changed");
    await page.getByRole("button", { name: "Back to file tree" }).tap();
    await page.getByRole("treeitem", { name: "drafts", exact: true }).tap();
    await page.getByRole("treeitem", { name: "note.txt", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Save changes?" });
    await expect(
      dialog.getByText("drafts/note.txt", { exact: true }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).tap();
    await expect(content).toContainText("Original changed");
  },
);

test(
  "スマホでフォルダーを移動するときに自分自身と配下、同名の項目がある移動先を選べない",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await mkdir(join(app.folder, "source", "nested"), { recursive: true });
    await mkdir(join(app.folder, "collision", "source"), { recursive: true });
    await mkdir(join(app.folder, "destination"));
    await app.files({ "source/nested/file.txt": "Keep this" });
    await openReading(page, app, true, "files");
    await longPress(
      page.getByRole("treeitem", { name: "source", exact: true }),
    );
    await page.getByRole("menuitem", { name: "Move…", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Move", exact: true });
    const button = (name: string) =>
      dialog.getByRole("button", { name, exact: true });
    await expect(button("Move here")).toBeDisabled();
    await expect(button("source")).toBeDisabled();
    await expect(button("nested")).toHaveCount(0);
    await button("collision").tap();
    await expect(dialog.getByRole("alert")).toHaveText(
      "An item with this name already exists.",
    );
    await expect(button("Move here")).toBeDisabled();
    await button("Back").tap();
    await button("destination").tap();
    await button("Move here").tap();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("treeitem", { name: "destination", exact: true }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      await readFile(
        join(app.folder, "destination/source/nested/file.txt"),
        "utf8",
      ),
    ).toBe("Keep this");
  },
);

test(
  "空のMarkdownを編集し、同名ファイルのうち選択したものだけを置換する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({
      "empty.md": "",
      "keep.txt": "keep",
      "change.txt": "change",
    });
    await openReading(page, app, false, "files");
    await page.getByRole("treeitem", { name: "empty.md" }).click();
    await expect(
      page.locator('[data-iori-view="file-editor"] .cm-content'),
    ).toBeVisible();
    const chooser = page.waitForEvent("filechooser");
    await clickFilesAction(page, "Upload files…");
    await (
      await chooser
    ).setFiles(
      ["keep.txt", "change.txt", "new.txt"].map((name) => ({
        name,
        mimeType: "text/plain",
        buffer: Buffer.from("new"),
      })),
    );
    const dialog = page.getByRole("dialog", { name: "Replace files" });
    await dialog.getByRole("checkbox", { name: "keep.txt" }).click();
    await dialog.getByRole("button", { name: "Replace" }).click();
    await expect(page.getByRole("treeitem", { name: "new.txt" })).toBeVisible();
    expect(await readFile(join(app.folder, "change.txt"), "utf8")).toBe("new");
    expect(await readFile(join(app.folder, "keep.txt"), "utf8")).toBe("keep");
  },
);
