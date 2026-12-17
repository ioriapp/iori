import { test, expect } from "./fixtures/test.ts";

test(
  "Hostを一覧から削除する確認に削除される情報と残る情報を表示する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator('[data-iori-action="open-connection"]').click();
    await page
      .getByRole("button", { name: "Remove from list", exact: true })
      .click();
    const dialog = page.locator('[data-iori-view="host-forget-confirmation"]');
    await expect(dialog).toContainText(
      "This removes the Host from this device’s list and ends the connection. Saved connection information stays on this device.",
    );
    await expect(dialog).toContainText(
      "Device registrations, data and programs on the Host stay unchanged.",
    );
    await expect(dialog).toContainText(
      "To use this Host again, connect with an invitation.",
    );
  },
);
