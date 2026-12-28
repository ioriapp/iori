import type { Page } from "@playwright/test";
import { launch } from "./fixtures/journeys.ts";
import { git, repository } from "./support/reading.ts";
import {
  type App,
  expect,
  openFolder,
  registerWebHost,
  terminalId,
  test,
  visibleTerminal,
} from "./fixtures/test.ts";

const mobileWeb = { tag: ["@phone", "@web-only", "@webkit-smoke"] };

test.describe("モバイルブラウザ", mobileWeb, () => {
  async function openTerminal(page: Page, app: App) {
    await app.open(page);
    await openFolder(page, app, true);
    await launch(page, "Bash");
    return terminalId(visibleTerminal(page));
  }

  test("横向きにして縦に戻してもスマホの画面と入力帯を保ち、割り当て済みのポートを表示しない", async ({
    page,
    registeredApp: app,
  }) => {
    const portrait = page.viewportSize()!;
    const id = await openTerminal(page, app);
    for (const { size, sameRow } of [
      { size: { width: 965, height: 450 }, sameRow: true },
      { size: portrait, sameRow: false },
    ]) {
      await page.setViewportSize(size);
      const tabs = page.getByRole("navigation", { name: "Workspace" });
      const back = page.getByRole("button", { name: "Back to list" });
      await expect(tabs).toBeInViewport({ ratio: 1 });
      const row = (await back.boundingBox())!;
      const tabBar = (await tabs.boundingBox())!;
      expect(tabBar.y < row.y + row.height).toBe(sameRow);
      await expect(
        tabs.getByRole("button", { name: "Terminal", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(visibleTerminal(page)).toHaveAttribute(
        "data-iori-terminal-id",
        id,
      );
      await expect(
        page.getByRole("button", { name: "Switch to batch input" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: /^(?:Ports|Forwarded ports)/ }),
      ).toHaveCount(0);
    }
  });

  test("キーボードで画面が低くなっても現在地、まとめて入力欄とキーの帯を表示する", async ({
    page,
    registeredApp: app,
  }) => {
    await openTerminal(page, app);
    await page.getByRole("button", { name: "Switch to batch input" }).tap();
    const input = page.getByRole("textbox", { name: "Type a command…" });
    await input.fill("first\nsecond\nthird\nfourth\nfifth\nsixth");
    await page.setViewportSize({
      width: page.viewportSize()!.width,
      height: 240,
    });
    await expect(
      page.getByRole("navigation", { name: "Workspace" }),
    ).toBeInViewport({ ratio: 1 });
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("button", { name: "Switch to live input" }),
    ).toBeInViewport({ ratio: 1 });
  });

  test("まとめて入力を広げても閉じても選択した位置から編集を続けられる", async ({
    page,
    registeredApp: app,
  }) => {
    await openTerminal(page, app);
    await page.getByRole("button", { name: "Switch to batch input" }).tap();
    const input = visibleTerminal(page).getByRole("textbox", {
      name: "Type a command…",
    });
    const expand = page.getByRole("button", { name: "Expand input" });
    const sheet = page.getByRole("dialog", { name: "Input" });
    const expanded = sheet.getByRole("textbox");
    const close = sheet.getByRole("button", { name: "Close" });
    await input.fill("ace");
    await input.press("ArrowLeft");
    await input.press("Shift+ArrowLeft");
    await expand.tap();
    await expect(expanded).toBeFocused();
    await expanded.press("b");
    await expect(expanded).toHaveValue("abe");
    await expanded.press("ArrowRight");
    await expanded.press("Shift+ArrowLeft");
    await close.tap();
    await expect(sheet).toBeHidden();
    await expect(input).toBeFocused();
    await input.press("c");
    await expect(input).toHaveValue("abc");

    await input.press("Home");
    await input.blur();
    await expand.tap();
    await expect(expanded).toBeFocused();
    await expanded.press("d");
    await expect(expanded).toHaveValue("abcd");
    await expanded.blur();
    await close.tap();
    await expect(sheet).toBeHidden();
    await expect(input).not.toBeFocused();
  });

  test("戻る操作でダイアログ、ファイルの詳細、Files タブから順に戻り一覧に移る", async ({
    page,
    registeredApp: app,
  }) => {
    await app.files({ "notes.md": "# Mobile notes\n" });
    await app.open(page);
    await openFolder(page, app, true);
    const start = page.locator('[data-iori-view="workspace-start"]');
    await expect(start).toBeVisible();
    await page.getByRole("button", { name: "Files", exact: true }).tap();
    const file = page.getByRole("treeitem", { name: "notes.md" });
    await file.tap();
    const heading = page.getByRole("heading", { name: "Mobile notes" });
    await expect(heading).toBeVisible();
    await page.getByRole("button", { name: "New tab", exact: true }).tap();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(heading).toBeVisible();
    await page.goBack();
    await expect(file).toBeVisible();
    await page.goBack();
    await expect(start).toBeVisible();
    await page.goBack();
    await expect(page.locator('[data-iori-view="mobile-list"]')).toBeVisible();
  });

  test("htmlとbodyに下スワイプ再読み込み抑止のoverscroll-behavior-y: containが適用され横軸はautoを保つ", async ({
    page,
    registeredApp: app,
  }) => {
    await app.open(page);
    await expect(page.locator('[data-iori-view="mobile-list"]')).toBeVisible();
    for (const element of [page.locator("html"), page.locator("body")]) {
      await expect(element).toHaveCSS("overscroll-behavior-y", "contain");
      await expect(element).toHaveCSS("overscroll-behavior-x", "auto");
    }
  });

  test("再読み込みで直前の Terminal と Files に復帰し、一覧へ移った後は一覧を保つ", async ({
    page,
    registeredApp: app,
  }) => {
    const id = await openTerminal(page, app);
    await page.reload();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      id,
    );
    await page.getByRole("button", { name: "Files", exact: true }).tap();
    const files = page.getByRole("tree", { name: "Files" });
    await expect(files).toBeVisible();
    await page.reload();
    await expect(files).toBeVisible();
    await page.getByRole("button", { name: "Back to list" }).tap();
    const list = page.locator('[data-iori-view="mobile-list"]');
    await expect(list).toBeVisible();
    await page.reload();
    await expect(
      list.locator(`[data-iori-terminal-row="${id}"]`),
    ).toBeVisible();
    await list.locator(`[data-iori-worktree-path="${app.folder}"]`).tap();
    await expect(files).toBeVisible();
    await page.goBack();
    await expect(list).toBeVisible();
  });

  test.describe("セルフホスト WebUI", () => {
    test.use({ selfHostedWeb: true });
    if (process.env.IORI_PORT) test.describe.configure({ mode: "default" });

    test("Files に worktree の切替と 3 つの操作を表示し、メニューに「新しいタブで開く」を表示しない", async ({
      page,
      app,
    }) => {
      await repository(app.folder);
      const feature = `${app.folder}-feature`;
      git(app.folder, "worktree", "add", "-b", "feature", feature);
      await registerWebHost(page, app);
      await openFolder(page, app, true);
      await page.getByRole("button", { name: "Back to list" }).tap();
      await page.getByRole("button", { name: "feature", exact: true }).tap();
      await page.getByRole("button", { name: "Files", exact: true }).tap();
      const toolbar = page.locator('[data-iori-part="files-list-header"]');
      const controls = [
        "feature",
        "Filter by file name",
        "Search in workspace",
        "More actions",
      ];
      for (const width of [390, 428]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(toolbar.getByRole("button")).toHaveCount(controls.length);
        for (const name of controls)
          await expect(
            toolbar.getByRole("button", { name, exact: true }),
          ).toBeInViewport({ ratio: 1 });
        await toolbar.getByRole("button", { name: "More actions" }).tap();
        const menu = page.getByRole("menu");
        await expect(
          menu.getByRole("menuitem", { name: "New file…" }),
        ).toBeVisible();
        await expect(
          menu.getByRole("menuitem", { name: "Open in a new tab" }),
        ).toHaveCount(0);
        await menu.press("Escape");
        await expect(menu).toBeHidden();
      }
    });

    test("横向きで起動しても Host のアンインストール操作を表示せず Git の変更ファイルから差分を開ける", async ({
      page,
      app,
    }) => {
      await repository(app.folder);
      await app.files({ "notes.md": "# Changed notes\n" });
      await page.setViewportSize({ width: 844, height: 390 });
      await registerWebHost(page, app);
      await openFolder(page, app, true);
      await page.getByRole("button", { name: "Back to list" }).tap();
      await page.getByRole("button", { name: "Settings", exact: true }).tap();
      const settings = page.getByRole("dialog", { name: "Settings" });
      await settings.getByRole("tab", { name: "Host", exact: true }).tap();
      await settings
        .getByRole("navigation")
        .getByRole("button", { name: app.hostName })
        .tap();
      await expect(
        settings.getByText("Uninstall iori Host", { exact: true }),
      ).toBeVisible();
      await expect(
        settings.getByRole("button", { name: "Uninstall", exact: true }),
      ).toHaveCount(0);
      await settings.getByRole("button", { name: "Close", exact: true }).tap();
      await page.getByRole("button", { name: "main", exact: true }).tap();
      await page.getByRole("button", { name: "Git", exact: true }).tap();
      const notes = page.locator(
        '[data-iori-action="git-change-select"][data-path="notes.md"]',
      );
      const diff = page.locator('[data-iori-scroll="git-diff"]');
      await expect(notes).toBeVisible();
      await expect(diff).toBeHidden();
      await notes.tap();
      await expect(notes).toBeHidden();
      await expect(
        page.locator('[data-iori-action="git-diff-split"]'),
      ).toBeHidden();
      await expect(diff).toContainText("Changed notes");
      await expect(
        diff.locator('[data-iori-scroll="git-diff-body"]'),
      ).toBeVisible();
      await page.getByRole("button", { name: "Back to changes" }).tap();
      await expect(page.getByRole("tab", { name: "History" })).toBeVisible();
    });

    test("通知リンクから開くと同じ worktree の保存済み Files より通知先の Terminal を優先し URL から通知情報を除去する", async ({
      page,
      app,
    }) => {
      await repository(app.folder);
      await registerWebHost(page, app);
      await openFolder(page, app, true);
      await launch(page, app.cliId);
      const id = await terminalId(visibleTerminal(page));
      const target = Buffer.from(
        JSON.stringify({ hostKey: app.hostKey, terminalId: id }),
      ).toString("base64url");
      await page.getByRole("button", { name: "Files", exact: true }).tap();
      const files = page.getByRole("tree", { name: "Files" });
      await expect(files).toBeVisible();
      await page.reload();
      await expect(files).toBeVisible();

      // Keep this tab's sessionStorage and load a new document with the fragment.
      await page.goto("about:blank");
      const root = new URL("/", app.url).href;
      await page.goto(root + "#notify=" + target);
      await expect(page).toHaveURL(root);
      await expect(
        page
          .getByRole("navigation", { name: "Workspace" })
          .getByRole("button", { name: "Conversation", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(visibleTerminal(page)).toBeVisible();
      await expect(files).toBeHidden();
    });
  });
});
