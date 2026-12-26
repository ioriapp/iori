import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test } from "./fixtures/test.ts";

test.beforeEach(async ({ page, registeredApp: app }) => {
  await app.open(page);
  await page.getByRole("button", { name: "Add folder", exact: true }).click();
  await page.getByRole("tab", { name: "Browse", exact: true }).click();
});

test(
  "新しいフォルダーの作成をキャンセルして入力へ戻り、確認して追加すると開始画面が開く",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const path = join(dirname(app.folder), "brand-new-project");
    const picker = page.getByRole("dialog", { name: "Add folder" });
    const input = picker.getByRole("combobox", { name: "Folder path" });
    await input.fill(join(path, "missing-parent"));
    await picker.getByRole("button", { name: /^Add\b/ }).click();
    await expect(picker.getByRole("alert")).toHaveText(
      "The folder was not found.",
    );
    await input.fill(path);
    await input.press("Control+Enter");
    const confirm = page.getByRole("dialog", { name: "Create folder" });
    const create = confirm.getByRole("button", {
      name: 'Create and add "brand-new-project"',
    });
    await expect(create).toBeFocused();
    await create.press("Escape");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(path);

    await input.fill(path + "/");
    await picker.getByRole("button", { name: /^Add\b/ }).click();
    await expect(confirm.getByText(path, { exact: true })).toBeVisible();
    await expect(create).toBeFocused();
    await create.press("Enter");
    await expect(picker).toBeHidden();
    await expect(
      page.getByRole("heading", {
        name: "Start in brand-new-project",
        exact: true,
      }),
    ).toBeVisible();
  },
);

test(
  "候補の表示後に同名のフォルダーが作成されると、エラーを表示して候補を更新する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const parent = dirname(app.folder);
    const path = join(parent, "new-project");
    const picker = page.getByRole("dialog", { name: "Add folder" });
    const input = picker.getByRole("combobox", { name: "Folder path" });
    const create = picker.getByRole("button", {
      name: /^Create and add "new-project"/,
    });
    await input.fill(path);
    await expect(create).toBeVisible();
    await mkdir(path);
    await create.click();
    await expect(picker.getByRole("alert")).toHaveText(
      "A folder or file with that name already exists.",
    );

    await input.fill(join(parent, "new-proj"));
    await expect(
      picker.getByRole("option", { name: "new-project", exact: true }),
    ).toBeVisible();
  },
);
