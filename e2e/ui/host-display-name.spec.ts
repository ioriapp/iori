import type { Page } from "@playwright/test";
import { expect, openFolder, test } from "./fixtures/test.ts";

async function openConnection(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: /^Host\b/ }).click();
  const field = page.getByRole("textbox", { name: "Host display name" });
  await expect(field).toBeEditable();
  return field;
}

test(
  "Hostの表示名を保存すると設定・サイドバー・開始タブ・Quick Openに反映され、再読み込み後も保持する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app);
    const field = await openConnection(page);
    const name = "Studio 👩‍💻 $&";
    await field.fill(`  ${name}  `);
    await field.press("Enter");
    const settings = page.getByRole("dialog", { name: "Settings" });
    await expect(settings.locator("header")).toContainText(name);
    await expect(
      settings.getByRole("navigation").getByRole("button", { name }),
    ).toContainText(name);
    await settings.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("button", { name })).toBeVisible();
    await expect(
      page.locator('[data-iori-view="workspace-start"]'),
    ).toContainText(name);
    await page.getByRole("button", { name: /^Quick Open/ }).click();
    const quickOpen = page.getByRole("dialog", { name: "Quick Open" });
    await quickOpen.getByRole("combobox").fill(name);
    await expect(
      quickOpen.getByRole("option", { name: /^project\b/ }),
    ).toContainText(name);
    await expect(
      quickOpen.getByRole("option", { name: /^Settings\b/ }),
    ).toContainText(name);
    await page.reload();
    await expect(await openConnection(page)).toHaveValue(name);
  },
);

test.describe("日本語の接続設定", () => {
  test.use({ locale: "ja-JP" });

  test(
    "スマホでHostの表示名を空欄にすると復帰先がわかり、保存すると既定の名前に戻る",
    { tag: "@phone" },
    async ({ page, registeredApp: app }) => {
      await app.request("host.name.set", { name: "作業用PC" });
      await app.open(page);
      await page.getByRole("button", { name: "設定", exact: true }).tap();
      await page.getByRole("tab", { name: /^Host\b/ }).tap();
      await page
        .getByRole("navigation")
        .getByRole("button", { name: "作業用PC" })
        .tap();
      const field = page.getByRole("textbox", { name: "Hostの表示名" });
      await expect(field).toHaveValue("作業用PC");
      await field.clear();
      await expect(field).toHaveAccessibleDescription(
        `保存すると「${app.hostName}」に戻ります。`,
      );
      const save = page.locator('[data-iori-action="save-host-display-name"]');
      await save.tap();
      await expect(field).toHaveAttribute(
        "placeholder",
        `既定（${app.hostName}）`,
      );
      await expect(save).toBeDisabled();
    },
  );
});

test(
  "文字数超過や制御文字のある名前は保存せず、離脱時にも入力を保持する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    const field = await openConnection(page);
    const section = page.locator('[data-iori-view="host-display-name"]');
    const longName = "💻".repeat(64);
    await field.fill(longName);
    await field.press("Enter");
    await expect(section.getByRole("alert")).toHaveText(
      "Enter a display name of 63 characters or fewer.",
    );
    await expect(field).toHaveValue(longName);
    await field.fill("\u200b");
    await field.press("Enter");
    await expect(section.getByRole("alert")).toHaveText(
      "The display name contains control characters. Retype the name.",
    );
    await expect(field).toHaveValue("\u200b");
    const invalid = "Studio\u202ePC";
    await field.fill(invalid);
    const display = page.getByRole("tab", { name: "This device" });
    const confirm = page.locator(
      '[data-iori-view="settings-discard-confirmation"]',
    );
    await display.click();
    await confirm.getByRole("button", { name: "Save", exact: true }).click();
    await expect(confirm).toBeHidden();
    await expect(section.getByRole("alert")).toHaveText(
      "The display name contains control characters. Retype the name.",
    );
    await expect(field).toHaveValue(invalid);
    await field.fill("Study");
    await display.click();
    await confirm.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "General", exact: true }),
    ).toBeVisible();
    await page.getByRole("tab", { name: /^Host\b/ }).click();
    await expect(field).toHaveValue("Study");
  },
);

test(
  "別のデバイスでHostの表示名が変わっても下書きを保ち、変更を破棄して最新の名前に戻すか上書きできる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    const field = await openConnection(page);
    const other = await app.addDevice();
    await other.app.open(other.page);
    const remote = await openConnection(other.page);
    const section = page.locator('[data-iori-view="host-display-name"]');
    const changeElsewhere = async (name: string) => {
      await field.fill("My draft");
      await remote.fill(name);
      await remote.press("Enter");
      await expect(
        section.getByText(
          `The display name changed to “${name}”. Saving will overwrite it.`,
        ),
      ).toBeVisible();
      await expect(field).toHaveValue("My draft");
    };
    await changeElsewhere("Office $&");
    await section.getByRole("button", { name: "Discard changes" }).click();
    await expect(field).toHaveValue("Office $&");
    await changeElsewhere("Studio {from}");
    await section.getByRole("button", { name: "Save", exact: true }).click();
    await expect(remote).toHaveValue("My draft");
    await expect(section.getByText(/Saving will overwrite it/)).toBeHidden();
  },
);
