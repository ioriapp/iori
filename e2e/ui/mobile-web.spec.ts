import type { Page } from "@playwright/test";
import { launch } from "./fixtures/journeys.ts";
import {
  type App,
  expect,
  openFolder,
  terminalId,
  test,
  visibleTerminal,
} from "./fixtures/test.ts";

test.describe("モバイルブラウザー", { tag: ["@phone", "@web-only"] }, () => {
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
    for (const size of [{ width: 965, height: 450 }, portrait]) {
      await page.setViewportSize(size);
      await expect(
        page.locator('[data-iori-part="mobile-location"]'),
      ).toBeVisible();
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
      page.locator('[data-iori-part="mobile-location"]'),
    ).toBeInViewport({ ratio: 1 });
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("button", { name: "Switch to live input" }),
    ).toBeInViewport({ ratio: 1 });
  });

  test("戻る操作でダイアログ、ファイルの詳細、Files タブから順に戻りホームに移る", async ({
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
    await expect(page.locator('[data-iori-view="mobile-home"]')).toBeVisible();
  });

  test("再読み込みで直前の Terminal と Files に復帰し、ホームへ移った後はホームを保つ", async ({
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
    await page.getByRole("button", { name: "Open sidebar" }).tap();
    await page.getByRole("button", { name: "Home", exact: true }).tap();
    const home = page.locator('[data-iori-view="mobile-home"]');
    await expect(home).toBeVisible();
    await page.reload();
    await expect(
      home.locator(`[data-iori-home-worktree-path="${app.folder}"]`),
    ).toBeVisible();
    await page.getByRole("button", { name: "Open sidebar" }).tap();
    await expect(
      page.locator(`[data-iori-worktree-path="${app.folder}"]`),
    ).toBeVisible();
    await page.goBack();
    await expect(home).toBeVisible();
  });
});
