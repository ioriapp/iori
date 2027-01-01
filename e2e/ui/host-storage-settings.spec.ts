import type { Page } from "@playwright/test";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { prepareReview } from "./fixtures/task-history.ts";
import { expect, test } from "./fixtures/test.ts";

async function openHostSettings(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: /^Host\b/ }).click();
  return page.getByRole("combobox", { name: "Retention period" });
}

async function selectOption(
  page: Page,
  combobox: ReturnType<Page["getByRole"]>,
  label: string,
) {
  await combobox.click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

test(
  "Hostの保持期間を30日から90日に延長し、自動削除しない設定を再読み込み後も保つ",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    const retention = await openHostSettings(page);
    await selectOption(page, retention, "30 days");
    await expect(retention).toHaveText("30 days");
    await selectOption(page, retention, "90 days (default)");
    await expect(retention).toHaveText("90 days (default)");
    await selectOption(page, retention, "Never delete automatically");
    await expect(
      page.getByRole("combobox", { name: "Deletion period" }),
    ).toBeVisible();
    await page.reload();
    const reloaded = await openHostSettings(page);
    await expect(reloaded).toHaveText("Never delete automatically");
  },
);

// Only change the close date of an already closed test conversation.
// The Host still calculates eligibility and checks the preview on deletion.
function ageConversation(folder: string, terminalId: string) {
  using db = new DatabaseSync(join(folder, "..", "iori-host", "host.sqlite"));
  db.prepare(
    `UPDATE team_conversations SET value_json=json_set(value_json,'$.closedAt',?)
     WHERE json_extract(value_json,'$.terminalId')=? AND json_extract(value_json,'$.closedAt') IS NOT NULL`,
  ).run(Date.now() - 31 * 86_400_000, terminalId);
}

test(
  "Hostのストレージで保持期間の短縮を取り消し、手動削除の対象が変わったら再確認して削除する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const delegate = await prepareReview(page, app, "Review the notes.");
    const closeReview = async () => {
      const terminalId = await delegate();
      await page
        .getByRole("button", { name: "Expand Board", exact: true })
        .click();
      const row = page
        .locator("[data-iori-child-id]")
        .filter({ hasText: "Review release" });
      const childId = (await row.getAttribute("data-iori-child-id"))!;
      await app.request("terminal.close", {
        terminalId,
        confirm: true,
        confirmedIds: [childId],
      });
      await expect(row).toBeHidden();
      return terminalId;
    };
    const first = await closeReview();
    const second = await closeReview();
    ageConversation(app.folder, first);

    const info = await app.request("teams.storage.info", {});
    const retention = await openHostSettings(page);
    await expect(
      page.getByText("Storage location", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(info.location, { exact: true })).toBeVisible();
    await expect(page.getByText("Storage used", { exact: true })).toBeVisible();
    await expect(
      page.getByText(new RegExp(`[\\d.,]+ [KM]?B · ${info.totalFiles} files$`)),
    ).toBeVisible();
    await expect(
      page.getByText("Reclaimable 0 B", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(/^Protected [1-9][\d.,]* [KM]?B$/),
    ).toBeVisible();
    await expect(page.getByText(/^Excluded [\d.,]+ [KM]?B$/)).toBeVisible();

    await selectOption(page, retention, "30 days");
    const change = page.getByRole("dialog", {
      name: "Change retention to 30 days and delete?",
    });
    await expect(change).toContainText("Messages 1 · Attachments 1");
    await change.getByRole("button", { name: "Cancel" }).click();
    await expect(retention).toHaveText("90 days (default)");

    await selectOption(page, retention, "Never delete automatically");
    const once = page.getByRole("combobox", {
      name: "Deletion period",
    });
    await expect(once).toHaveText("Older than 90 days");
    const remove = page.getByRole("button", { name: "Delete now…" });
    await expect(remove).toBeDisabled();
    await selectOption(page, once, "Older than 30 days");
    await expect(
      page.getByText(/^Reclaimable [1-9][\d.,]* [KM]?B$/),
    ).toBeVisible();
    await remove.click();
    const confirm = page.getByRole("dialog", {
      name: "Delete saved messages and attachments?",
    });
    await expect(confirm).toContainText("older than 30 days");
    await expect(confirm).toContainText("Messages 1 · Attachments 1");

    ageConversation(app.folder, second);
    const apply = confirm.getByRole("button", { name: "Delete", exact: true });
    await apply.click();
    await expect(confirm.getByRole("alert")).toHaveText(
      "Deletion targets changed. Review them again.",
    );
    await expect(confirm).toContainText("Messages 2 · Attachments 2");
    await apply.click();
    await expect(confirm).toBeHidden();
    await expect(
      page.getByText(/Deleted Messages 2 · Attachments 2/),
    ).toBeVisible();
    await expect(remove).toBeDisabled();
  },
);
