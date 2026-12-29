import { expect, test } from "./fixtures/test.ts";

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
