import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { test, expect, type App } from "./fixtures/test.ts";

async function addModel(app: App) {
  const script = fileURLToPath(
    new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
  );
  const result = await app.request("cli.definition.simple", {
    cliId: app.cliId,
    simple: {
      name: app.cliId,
      command: `'${process.execPath}' '${script}'`,
      modelArgument: "",
      models: ["test-model"],
    },
  });
  expect(result).toHaveProperty("cliId", app.cliId);
}

test(
  "Automationを作成して編集し実行結果を開く",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await addModel(app);
    await app.faults.hold("cli.list");
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Automations", exact: true })
      .click();
    await page
      .getByRole("button", { name: "New automation", exact: true })
      .click();
    await expect(
      page.getByText("Unsaved changes", { exact: true }),
    ).toBeHidden();
    await app.faults.clear();
    await page.getByRole("combobox", { name: /^CLI and model:/ }).click();
    const model = page.getByRole("option", {
      name: `${app.cliId} › test-model`,
      exact: true,
    });
    await model.click();
    await page
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("Daily work");
    await page
      .getByRole("textbox", { name: "Instructions", exact: true })
      .fill("Perform the work.");
    await page
      .getByRole("textbox", { name: "Folder", exact: true })
      .fill(app.folder);
    await page.getByRole("combobox", { name: "Schedule", exact: true }).click();
    await page.getByRole("option", { name: "Once", exact: true }).click();
    const once = page.getByLabel("Date and time", { exact: true });
    for (const value of ["", "2000-01-01T00:00"]) {
      await once.fill(value);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText("future");
    }
    await page.getByRole("combobox", { name: "Schedule", exact: true }).click();
    await page.getByRole("option", { name: "Daily", exact: true }).click();
    const folder = page.getByRole("textbox", { name: "Folder", exact: true });
    await folder.fill(app.folder + "/missing");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Folder not found.");
    await folder.fill(app.folder);
    const type = page.getByRole("combobox", { name: "Type", exact: true });
    await type.click();
    await page.getByRole("option", { name: "Team", exact: true }).click();
    await type.click();
    await page.getByRole("option", { name: "Single CLI", exact: true }).click();
    await expect(
      page.getByRole("combobox", { name: /^CLI and model:/ }),
    ).toContainText("test-model");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Run now", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("textbox", { name: "Instructions", exact: true })
      .fill("Perform the edited work.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Save", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "Automations", exact: true })
      .last()
      .click();
    const row = page.getByRole("button", { name: /Daily work/ });
    await expect(row).toContainText("Next run:");
    await row.click();
    await expect(
      page.getByRole("textbox", { name: "Instructions", exact: true }),
    ).toHaveValue("Perform the edited work.");
    await page.getByRole("button", { name: "Run now", exact: true }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Run started" })
      .getByRole("button", { name: "Open conversation", exact: true })
      .click();
    await expect(
      page.locator('[data-iori-view="terminal"][data-iori-displayed="true"]'),
    ).toBeVisible();
  },
);

async function editReview(page: Page, app: App, once = false) {
  await addModel(app);
  const result = await app.request("automation.save", {
    definition: {
      name: "Daily review",
      instruction: "Review all changes.",
      cwd: app.folder,
      target: {
        kind: "cli",
        candidate: {
          id: app.cliId,
          cli: app.cliId,
          model: "test-model",
          tools: [],
          minimum: "",
        },
      },
      schedule: once
        ? { kind: "once", at: Date.now() + 1500 }
        : { kind: "manual" },
      missed: "skip",
      enabled: true,
    },
  });
  assert.ok("automation" in result);
  const { automation } = result;
  await app.open(page);
  await page
    .getByRole("button", { name: "AI Agents/Teams", exact: true })
    .click();
  await page.getByRole("button", { name: "Automations", exact: true }).click();
  await page.getByRole("button", { name: /Daily review/ }).click();
  const instructions = page.getByRole("textbox", {
    name: "Instructions",
    exact: true,
  });
  if (!once) await instructions.fill("Review my changes.");
  return { automation, instructions };
}

test(
  "実行済みの一回の予定から毎週に変更すると有効になる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { instructions } = await editReview(page, app, true);
    const enabled = page.getByRole("switch", { name: "Enabled", exact: true });
    await expect(enabled).not.toBeChecked();
    await instructions.fill("Review once more.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByText("Settings saved", { exact: true }),
    ).toBeVisible();
    await expect(enabled).not.toBeChecked();
    await page.getByRole("combobox", { name: "Schedule", exact: true }).click();
    await page.getByRole("option", { name: "Every week", exact: true }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(enabled).toBeChecked();
  },
);

test(
  "Automationの下書きを一覧で確認して破棄する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { instructions } = await editReview(page, app);
    await page
      .getByRole("button", { name: "Automations", exact: true })
      .last()
      .click();
    const row = page.getByRole("button", { name: /Daily review/ });
    await expect(row).toContainText("Unsaved changes");
    await row.click();
    await page.getByRole("button", { name: "Automation actions" }).click();
    await page.getByRole("menuitem", { name: "Discard changes" }).click();
    await page
      .getByRole("dialog", { name: "Discard changes?" })
      .getByRole("button", { name: "Discard changes" })
      .click();
    await expect(instructions).toHaveValue("Review all changes.");
  },
);

test(
  "Automationの編集中に先に保存された変更を上書きせず、競合の確認から再読み込みする",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { automation, instructions } = await editReview(page, app);
    await app.request("automation.save", {
      id: automation.id,
      baseVersion: automation.version,
      definition: {
        ...automation,
        instruction: "Review the release.",
        enabled: false,
      },
    });
    await expect(
      page.getByRole("switch", { name: "Enabled", exact: true }),
    ).not.toBeChecked();
    await expect(instructions).toHaveValue("Review my changes.");
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    const conflict = page.getByRole("dialog", {
      name: "This automation has changed.",
    });
    await expect(conflict).toContainText("Instructions");
    await expect(conflict).toContainText("Enabled");
    expect(
      (await app.request("automation.list", {})).automations[0].instruction,
    ).toBe("Review the release.");
    await conflict.getByRole("button", { name: "Reload", exact: true }).click();
    await expect(instructions).toHaveValue("Review the release.");
    await expect(save).toBeDisabled();
  },
);

test(
  "Automationの保存前に置換された実行対象のCLIとモデルを確認して上書きできる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { automation } = await editReview(page, app);
    assert.ok(automation.target.kind === "cli");
    const { candidate } = automation.target;
    const to = { cli: app.cliId, model: "release-model" };
    await app.request("teams.model.replace", {
      from: { cli: candidate.cli, model: candidate.model },
      to,
      teams: [],
      automations: [
        {
          id: automation.id,
          expectedVersion: automation.version,
          expectedCli: candidate.cli,
          expectedModel: candidate.model,
          candidate: { ...candidate, ...to },
        },
      ],
    });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const conflict = page.getByRole("dialog", {
      name: "This automation has changed.",
    });
    await expect(conflict).toContainText("Changed fields");
    await expect(conflict).toContainText(`${app.cliId} › release-model`);
    await expect(conflict).not.toContainText("Instructions");
    await conflict.getByRole("button", { name: "Overwrite" }).click();
    await expect(conflict).toBeHidden();
    expect(
      (await app.request("automation.list", {})).automations,
    ).toMatchObject([
      { instruction: "Review my changes.", target: automation.target },
    ]);
  },
);

test(
  "編集中に削除されたAutomationを新しく保存しても有効スイッチの表示と保存値が一致する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { automation } = await editReview(page, app);
    const enabled = page.getByRole("switch", { name: "Enabled", exact: true });
    await app.request("automation.save", {
      id: automation.id,
      baseVersion: automation.version,
      definition: { ...automation, enabled: false, name: "Other review" },
    });
    await expect(enabled).not.toBeChecked();
    await enabled.click();
    await expect(enabled).toBeChecked();
    await enabled.click();
    await expect(enabled).not.toBeChecked();
    await app.request("automation.delete", { id: automation.id });
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    const conflict = page.getByRole("dialog", {
      name: "This automation was deleted.",
    });
    await conflict.getByRole("button", { name: "Cancel" }).click();
    await expect(enabled).not.toBeChecked();
    await enabled.click();
    await expect(conflict).toBeVisible();
    await expect(
      page.getByRole("switch", {
        name: "Enabled",
        exact: true,
        includeHidden: true,
      }),
    ).toBeChecked();
    await conflict.getByRole("button", { name: "Cancel" }).click();
    await expect(enabled).not.toBeChecked();
    await save.click();
    await conflict
      .getByRole("button", { name: "Save as New Automation" })
      .click();
    await expect(conflict).toBeHidden();
    await expect(enabled).not.toBeChecked();
    expect(
      (await app.request("automation.list", {})).automations,
    ).toMatchObject([{ instruction: "Review my changes.", enabled: false }]);
  },
);

test(
  "Webhookを有効にしてトークンを再生成する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await addModel(app);
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Automations", exact: true })
      .click();
    await page
      .getByRole("button", { name: "New automation", exact: true })
      .click();
    await page.getByRole("combobox", { name: /^CLI and model:/ }).click();
    await page
      .getByRole("option", { name: `${app.cliId} › test-model`, exact: true })
      .click();
    await page
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("Webhook work");
    await page
      .getByRole("textbox", { name: "Instructions", exact: true })
      .fill("Perform the work.");
    await page
      .getByRole("textbox", { name: "Folder", exact: true })
      .fill(app.folder);
    await page
      .getByRole("switch", { name: "Run from webhook", exact: true })
      .click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page
      .getByRole("button", { name: "Regenerate token", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Regenerate the token?" });
    await dialog
      .getByRole("button", { name: "Regenerate", exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("switch", { name: "Run from webhook", exact: true }),
    ).toBeChecked();
  },
);

test(
  "CLI一覧の到着前に新しいAutomationを開いても保存できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await addModel(app);
    await app.faults.hold("cli.list");
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Automations", exact: true })
      .click();
    await page
      .getByRole("button", { name: "New automation", exact: true })
      .click();
    await app.faults.clear();
    await expect(
      page.getByRole("combobox", { name: /^CLI and model:/ }),
    ).toContainText("›");
    await page
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("Delayed CLI work");
    await page
      .getByRole("textbox", { name: "Instructions", exact: true })
      .fill("Perform the work.");
    await page
      .getByRole("textbox", { name: "Folder", exact: true })
      .fill(app.folder);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Run now", exact: true }),
    ).toBeVisible();
  },
);

test(
  "履歴の続きを表示し、受信内容の読み込みに失敗した回を再試行して本文を開く",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await addModel(app);
    const saved = await app.request("automation.save", {
      definition: {
        name: "Webhook history",
        instruction: "Read the webhook.",
        cwd: app.folder,
        target: {
          kind: "cli",
          candidate: {
            id: app.cliId,
            cli: app.cliId,
            model: "test-model",
            tools: [],
            minimum: "",
          },
        },
        schedule: { kind: "manual" },
        webhook: { scope: "local" },
        missed: "skip",
        enabled: true,
      },
    });
    assert.ok("automation" in saved);
    const { automation } = saved;
    const { webhook } = await app.request("automation.list", {});
    const body = "Sample webhook delivery";
    const delivery = await fetch(
      `http://127.0.0.1:${webhook?.port}/hooks/${automation.id}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${automation.webhookToken}` },
        body,
      },
    );
    expect(delivery.status).toBe(202);

    await app.request("automation.save", {
      id: automation.id,
      definition: { ...automation, enabled: false },
    });
    for (let i = 0; i < 50; i++) {
      const skipped = await fetch(
        `http://127.0.0.1:${webhook?.port}/hooks/${automation.id}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${automation.webhookToken}` },
          body,
        },
      );
      expect(skipped.status).toBe(202);
      await skipped.text();
    }
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Automations", exact: true })
      .click();
    await page.getByRole("button", { name: /Webhook history/ }).click();
    const more = page.getByRole("button", { name: "Show More", exact: true });
    await expect(more).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Received content", exact: true }),
    ).toHaveCount(0);
    await more.click();
    await expect(more).toBeHidden();
    await app.faults.fail("automation.received");
    await page
      .getByRole("button", { name: "Received content", exact: true })
      .click();
    const alert = page
      .getByRole("alert")
      .filter({ hasText: "The Host could not complete this operation." });
    await expect(alert).toBeVisible();
    await app.faults.clear();
    await alert.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "Received content" }).getByText(body),
    ).toBeVisible();
  },
);

test(
  "履歴の取得失敗で未実行表示を出さず再試行で0件表示へ回復する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await addModel(app);
    await app.request("automation.save", {
      definition: {
        name: "History error check",
        instruction: "Check history state.",
        cwd: app.folder,
        target: {
          kind: "cli",
          candidate: {
            id: app.cliId,
            cli: app.cliId,
            model: "test-model",
            tools: [],
            minimum: "",
          },
        },
        schedule: { kind: "manual" },
        missed: "skip",
        enabled: true,
      },
    });
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Automations", exact: true })
      .click();
    await app.faults.fail("automation.history");
    await page.getByRole("button", { name: /History error check/ }).click();
    const historySection = page.locator(
      '[data-iori-view="automation-history"]',
    );
    const errorAlert = historySection.getByRole("alert");
    await expect(errorAlert).toContainText(
      "Could not load automation history. Retry.",
    );
    await expect(historySection.getByText("Not run yet.")).toHaveCount(0);
    await app.faults.clear();
    await errorAlert
      .getByRole("button", { name: "Retry", exact: true })
      .click();
    await expect(
      historySection.getByText("Not run yet.", { exact: true }),
    ).toBeVisible();
  },
);
