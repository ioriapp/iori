import { centeredDialogFrame } from "./fixtures/browser.ts";
import { expect, test, openFolder } from "./fixtures/test.ts";

test.beforeEach(async ({ page }) => {
  await page.route("**/src/native-platform-web.ts", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `
          export * from "./native-platform-web.ts?base";
          import { invoke as web } from "./native-platform-web.ts?base";
          export const hasWindowChrome = true;
          export async function invoke(command, args) {
            if (command === "plugin:window|is_maximized") return false;
            if (command === "plugin:window|close") return window.recordWindowClose();
            return web(command, args);
          }
        `,
    }),
  );
});

test(
  "幅700pxのWindowsで右上の閉じるボタンはダイアログだけを閉じる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 700, height: 900 });
    // Keep WindowChrome and native.closeWindow. Substitute the OS calls only.
    let closed = false;
    await page.exposeFunction("recordWindowClose", () => {
      closed = true;
    });
    await app.open(page);
    const caption = page.getByRole("button", { name: "Close window" });
    await expect(caption).toBeVisible();
    const windowButton = (await caption.boundingBox())!;
    await page.getByRole("button", { name: "Add folder", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add folder" });
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeVisible();
    const box = (await close.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 4);
    expect(closed).toBe(false);
    await expect(dialog).toBeHidden();
    expect(box.y).toBeGreaterThanOrEqual(windowButton.y + windowButton.height);
  },
);

test(
  "低いWindowsウィンドウでも作業ダイアログはタイトルバーの下で中央に揃い、Quick OpenとFilesの検索が画面内に収まる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1024, height: 540 });
    await app.open(page);
    const caption = page.locator('[data-iori-part="window-controls"]');
    await expect(caption).toBeVisible();
    const { y, height } = (await caption.boundingBox())!;
    await page.getByRole("button", { name: "Add folder", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add folder" });
    await centeredDialogFrame(dialog, y + height);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await openFolder(page, app);
    await page.getByRole("tab", { name: "Files", exact: true }).click();
    for (const [key, name] of [
      ["Control+Shift+K", "Quick Open"],
      ["Control+p", "Go to file"],
    ] as const) {
      await page.keyboard.press(key);
      const palette = page.getByRole("dialog", { name });
      await expect(palette).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(palette).toBeHidden();
    }
  },
);
