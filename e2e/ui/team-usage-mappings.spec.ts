import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { createTeam } from "./fixtures/journeys.ts";
import {
  expect,
  openFolder,
  sendLine,
  terminalId,
  test,
  visibleTerminal,
  waitForCliUsage,
  waitForCliUsageMappings,
  type App,
} from "./fixtures/test.ts";

const scriptedCli = fileURLToPath(
  new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
);

async function saveCliWithUsage(
  app: App,
  {
    id,
    name,
    windows,
    usageGroups,
    usageNamedGroupsOnly,
  }: {
    id: string;
    name: string;
    windows: { name?: string; remaining: number; minutes: number }[];
    usageGroups?: string[];
    usageNamedGroupsOnly?: boolean;
  },
) {
  const uploadId = randomUUID();
  const script = `console.log(JSON.stringify({ windows: ${JSON.stringify(windows)} }));`;
  await app.request("cli.definition.file.write", {
    uploadId,
    first: true,
    data: Buffer.from(script).toString("base64"),
  });
  await app.request("cli.definition.save", {
    definition: JSON.stringify({
      schema: 1,
      id,
      name,
      command: { shell: "node --version" },
      usage: { script: "usage.mjs" },
      ...(usageGroups ? { usageGroups } : {}),
      ...(usageNamedGroupsOnly ? { usageNamedGroupsOnly: true } : {}),
    }),
    files: [{ name: "usage.mjs", uploadId }],
  });
}

async function saveConsumerCli(
  app: App,
  {
    id,
    name,
    models,
    usageMappings,
  }: {
    id: string;
    name: string;
    models: string[];
    usageMappings?: {
      kind: "all" | "provider" | "model";
      name: string;
      target: { cli: string; windowName?: string } | null;
    }[];
  },
) {
  await app.request("cli.definition.save", {
    definition: JSON.stringify({
      schema: 1,
      id,
      name,
      command: { shell: `'${process.execPath}' '${scriptedCli}'` },
      models: { candidates: models },
      launch: { model: ["--model", "{model}"] },
      ...(usageMappings ? { usageMappings } : {}),
    }),
  });
}

async function openTeamWorker(page: Page, teamName: string) {
  await page
    .getByRole("button", { name: "AI Agents/Teams", exact: true })
    .click();
  await page.getByRole("button", { name: "Teams", exact: true }).click();
  await page
    .getByRole("button", { name: new RegExp(`${teamName} Version`) })
    .click();
  await page.getByRole("button", { name: "Worker", exact: true }).click();
}

test(
  "チーム候補ポップオーバーで利用枠の参照先を即時保存し、チーム下書きを変えずに実測値と未設定警告を表示する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await saveCliWithUsage(app, {
      id: "source-go",
      name: "OpenCode",
      windows: [
        { name: "OpenCode Go", remaining: 25, minutes: 300 },
        { name: "OpenCode Go", remaining: 60, minutes: 10080 },
      ],
      usageGroups: ["OpenCode Go"],
      usageNamedGroupsOnly: true,
    });
    await saveCliWithUsage(app, {
      id: "source-beta",
      name: "Source Beta",
      windows: [{ remaining: 40, minutes: 300 }],
    });
    await saveConsumerCli(app, {
      id: "consumer-a",
      name: "Consumer A",
      models: ["opencode-go/model-1", "anthropic/claude-1"],
      usageMappings: [
        {
          kind: "provider",
          name: "opencode-go",
          target: { cli: "source-go", windowName: "OpenCode Go" },
        },
      ],
    });
    await waitForCliUsage(app, ["source-go", "source-beta"]);

    const { id: teamId } = await createTeam(app, {
      name: "Usage popover team",
      cli: app.cliId,
      roles: [
        {
          name: "Worker",
          candidate: {
            cli: "consumer-a",
            model: "opencode-go/model-1",
            minimum: "50",
          },
        },
      ],
      makeDefault: false,
    });
    const read = await app.request("teams.read", { teamId });
    read.saved.roles[0].candidates.medium.push({
      id: "second",
      cli: "consumer-a",
      model: "anthropic/claude-1",
      tools: [],
      minimum: "",
    });
    await app.request("teams.save", {
      teamId,
      baseVersion: read.saved.version,
      definition: read.saved,
    });

    await app.open(page);
    await openTeamWorker(page, "Usage popover team");

    const save = page.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeDisabled();

    const usageButtons = page.locator('[data-iori-action="candidate-usage"]');
    const firstUsageLine = page
      .locator('[data-iori-usage="source-go"]')
      .first();
    await expect(firstUsageLine).toContainText("Usage for OpenCode");
    await expect(firstUsageLine).not.toContainText("Usage for OpenCode Go");
    await expect(firstUsageLine).toContainText("OpenCode Go 5h 75% used");
    await expect(firstUsageLine).toContainText("7d 40% used");
    await expect(page.locator('[data-iori-usage="source-beta"]')).toHaveCount(
      0,
    );

    await usageButtons.nth(0).click();
    const firstSelect = page.locator(
      '[data-iori-field="candidate-usage-source"]',
    );
    await expect(firstSelect).toHaveValue("auto");
    await firstSelect.selectOption("none");
    await waitForCliUsageMappings(app, "consumer-a", [
      { kind: "provider", name: "opencode-go", target: null },
    ]);
    await page.keyboard.press("Escape");

    await expect(save).toBeDisabled();
    await expect(
      page.getByText(
        "This model’s usage limits are set to None, so usage settings aren’t applied.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.locator('[data-iori-usage="source-go"]')).toHaveCount(0);

    await usageButtons.nth(0).click();
    await firstSelect.selectOption("auto");
    await waitForCliUsageMappings(app, "consumer-a", []);
    await page.keyboard.press("Escape");

    await expect(
      page.getByText(
        "This model’s usage limits are set to None, so usage settings aren’t applied.",
        { exact: true },
      ),
    ).toHaveCount(0);
    await expect(firstUsageLine).toContainText("Usage for OpenCode");
    await expect(firstUsageLine).toContainText("OpenCode Go 5h 75% used");
    await expect(save).toBeDisabled();

    await usageButtons.nth(1).click();
    const secondSelect = page.locator(
      '[data-iori-field="candidate-usage-source"]',
    );
    const sourceBetaValue = await secondSelect
      .locator("option", { hasText: "Source Beta" })
      .getAttribute("value");
    await app.faults.hold("cli.usage.mappings.set");
    await secondSelect.selectOption({ label: "Source Beta" });
    await expect(secondSelect).toBeDisabled();
    await expect(secondSelect).toHaveValue(sourceBetaValue!);
    await app.faults.clear();
    await waitForCliUsageMappings(app, "consumer-a", [
      { kind: "provider", name: "anthropic", target: { cli: "source-beta" } },
    ]);
    await expect(secondSelect).toBeEnabled();
    await page.keyboard.press("Escape");

    await expect(save).toBeDisabled();
    const secondUsageLine = page.locator('[data-iori-usage="source-beta"]');
    await expect(secondUsageLine).toContainText("Usage for Source Beta");
    await expect(secondUsageLine).toContainText("5h 60% used");

    await page.reload();
    await openTeamWorker(page, "Usage popover team");
    await expect(page.locator('[data-iori-usage="source-go"]')).toContainText(
      "Usage for OpenCode",
    );
    await expect(page.locator('[data-iori-usage="source-beta"]')).toContainText(
      "Usage for Source Beta",
    );
    await expect(save).toBeDisabled();
  },
);

test(
  "全体規則を設定したモデルのポップオーバーは自動の参照先を表示し、モデル未選択では参照先選択欄を出さない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await saveCliWithUsage(app, {
      id: "source-beta",
      name: "Source Beta",
      windows: [{ remaining: 40, minutes: 300 }],
    });
    await saveConsumerCli(app, {
      id: "consumer-all",
      name: "Consumer All",
      models: ["anthropic/claude-1"],
    });
    await app.request("cli.usage.mappings.set", {
      cliId: "consumer-all",
      mappings: [{ kind: "all", name: "", target: { cli: "source-beta" } }],
    });
    await waitForCliUsage(app, ["source-beta"]);

    const { id: teamId } = await createTeam(app, {
      name: "All rule popover team",
      cli: app.cliId,
      roles: [
        {
          name: "Worker",
          candidate: {
            cli: "consumer-all",
            model: "anthropic/claude-1",
            minimum: "",
          },
        },
      ],
      makeDefault: false,
    });
    const read = await app.request("teams.read", { teamId });
    read.saved.roles[0].candidates.medium.push({
      id: "default-model",
      cli: "consumer-all",
      model: "",
      tools: [],
      minimum: "",
    });
    await app.request("teams.save", {
      teamId,
      baseVersion: read.saved.version,
      definition: read.saved,
    });

    await app.open(page);
    await openTeamWorker(page, "All rule popover team");

    const usageButtons = page.locator('[data-iori-action="candidate-usage"]');
    await usageButtons.nth(0).click();
    const select = page.locator('[data-iori-field="candidate-usage-source"]');
    await expect(select).toHaveValue("auto");
    await expect(select.locator("option:checked")).toHaveText(
      "Auto (Source Beta)",
    );
    await page.keyboard.press("Escape");

    await usageButtons.nth(1).click();
    await expect(
      page
        .getByRole("dialog")
        .or(page.locator('[data-slot="popover-content"]')),
    ).toBeVisible();
    await expect(
      page.locator('[data-iori-field="candidate-usage-source"]'),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
  },
);

test(
  "スマホ幅の候補行は長い利用枠名でも最少残量の枠を隠さず折り返して表示する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await saveCliWithUsage(app, {
      id: "source-long",
      name: "OpenCode Long Verification Name",
      windows: [
        { name: "OpenCode Go", remaining: 25, minutes: 300 },
        { name: "OpenCode Go", remaining: 60, minutes: 10080 },
      ],
      usageGroups: ["OpenCode Go"],
      usageNamedGroupsOnly: true,
    });
    await saveConsumerCli(app, {
      id: "consumer-mobile",
      name: "Consumer Mobile",
      models: ["opencode-go/model-1"],
      usageMappings: [
        {
          kind: "provider",
          name: "opencode-go",
          target: { cli: "source-long", windowName: "OpenCode Go" },
        },
      ],
    });
    await waitForCliUsage(app, ["source-long"]);

    await createTeam(app, {
      name: "Mobile usage team",
      cli: app.cliId,
      roles: [
        {
          name: "Worker",
          candidate: {
            cli: "consumer-mobile",
            model: "opencode-go/model-1",
            minimum: "50",
          },
        },
      ],
      makeDefault: false,
    });

    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    await page
      .getByRole("button", { name: /Mobile usage team Version/ })
      .click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Worker", exact: true }).click();
    await page
      .getByRole("button", { name: /Consumer Mobile › opencode-go\/model-1/ })
      .click();

    const usageLine = page.locator('[data-iori-usage="source-long"]');
    await expect(usageLine).toBeVisible();
    await expect(usageLine).toContainText(
      "Usage for OpenCode Long Verification Name",
    );
    const visibleWindows = usageLine.locator(
      "[data-iori-usage-window]:not([hidden])",
    );
    await expect(visibleWindows.first()).toBeVisible();
    await expect(usageLine).toContainText("75% used");
  },
);

test(
  "AI Agentsのモデルが使う利用枠で既定行・即時実測値表示・追加・削除・保存後の保持を確認する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await saveCliWithUsage(app, {
      id: "source-go",
      name: "OpenCode",
      windows: [
        { name: "OpenCode Go", remaining: 25, minutes: 300 },
        { name: "OpenCode Go", remaining: 60, minutes: 10080 },
      ],
      usageGroups: ["OpenCode Go"],
      usageNamedGroupsOnly: true,
    });
    await saveCliWithUsage(app, {
      id: "source-beta",
      name: "Source Beta",
      windows: [{ remaining: 40, minutes: 300 }],
    });
    await saveConsumerCli(app, {
      id: "consumer-a",
      name: "Consumer A",
      models: ["opencode-go/model-1", "anthropic/claude-1", "openai/gpt-1"],
      usageMappings: [
        {
          kind: "provider",
          name: "opencode-go",
          target: { cli: "source-go", windowName: "OpenCode Go" },
        },
      ],
    });
    await waitForCliUsage(app, ["source-go", "source-beta"]);

    const openConsumer = async () => {
      await page
        .getByRole("button", { name: "AI Agents/Teams", exact: true })
        .click();
      await page
        .getByRole("button", {
          name: "Consumer A User definition",
          exact: true,
        })
        .click();
    };

    await app.open(page);
    await openConsumer();

    const consumerRow = page.locator('[data-iori-cli-row="consumer-a"]');
    await expect(
      consumerRow.getByText("Usage limits used by models", { exact: true }),
    ).toBeVisible();

    const defaultSelect = consumerRow.getByRole("combobox", {
      name: "Consumer A opencode-go",
      exact: true,
    });
    await expect(defaultSelect).toHaveValue("auto");
    await expect(
      consumerRow.locator('[data-iori-usage="source-go"]').first(),
    ).toContainText("5h 75% used");

    const otherSelect = consumerRow.getByRole("combobox", {
      name: "Consumer A Other models",
      exact: true,
    });
    await otherSelect.selectOption({ label: "Source Beta" });
    await expect(
      consumerRow.locator('[data-iori-usage="source-beta"]').first(),
    ).toContainText("5h 60% used");

    const add = consumerRow.locator('[data-iori-action="add-usage-mapping"]');
    await add.click();
    await page.getByRole("option", { name: /^anthropic\b/ }).click();
    const anthropicSelect = consumerRow.getByRole("combobox", {
      name: "Consumer A anthropic",
      exact: true,
    });
    await expect(anthropicSelect).toBeVisible();
    await anthropicSelect.selectOption({ label: "OpenCode Go" });
    await expect(
      consumerRow.locator('[data-iori-usage="source-go"]'),
    ).toHaveCount(2);

    await add.click();
    await page.getByRole("option", { name: /^openai\b/ }).click();
    const openaiSelect = consumerRow.getByRole("combobox", {
      name: "Consumer A openai",
      exact: true,
    });
    await expect(openaiSelect).toBeVisible();
    await openaiSelect
      .locator("..")
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    await expect(openaiSelect).toHaveCount(0);

    await consumerRow.locator('[data-iori-action="save-cli-settings"]').click();
    await expect(
      consumerRow.getByText("Settings saved", { exact: true }),
    ).toBeVisible();

    await page.reload();
    await openConsumer();
    await expect(otherSelect.locator("option:checked")).toHaveText(
      "Source Beta",
    );
    await expect(anthropicSelect.locator("option:checked")).toHaveText(
      "OpenCode Go",
    );
    await expect(openaiSelect).toHaveCount(0);
    await expect(
      consumerRow.locator('[data-iori-usage="source-beta"]').first(),
    ).toContainText("5h 60% used");
    await expect(
      consumerRow.locator('[data-iori-usage="source-go"]'),
    ).toHaveCount(2);
  },
);

test(
  "同じ利用枠を参照する別CLIへの一括置換で設定を引き継ぎ、別利用枠への置換では注記を出して%を保持する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await saveCliWithUsage(app, {
      id: "source-go",
      name: "OpenCode",
      windows: [
        { name: "OpenCode Go", remaining: 25, minutes: 300 },
        { name: "OpenCode Go", remaining: 60, minutes: 10080 },
      ],
      usageGroups: ["OpenCode Go"],
      usageNamedGroupsOnly: true,
    });
    await saveCliWithUsage(app, {
      id: "source-beta",
      name: "Source Beta",
      windows: [{ remaining: 40, minutes: 300 }],
    });
    await saveConsumerCli(app, {
      id: "consumer-a",
      name: "Consumer A",
      models: ["opencode-go/model-1"],
      usageMappings: [
        {
          kind: "provider",
          name: "opencode-go",
          target: { cli: "source-go", windowName: "OpenCode Go" },
        },
      ],
    });
    await saveConsumerCli(app, {
      id: "consumer-b",
      name: "Consumer B",
      models: ["opencode-go/model-1", "beta/model-1"],
      usageMappings: [
        {
          kind: "provider",
          name: "opencode-go",
          target: { cli: "source-go", windowName: "OpenCode Go" },
        },
        {
          kind: "provider",
          name: "beta",
          target: { cli: "source-beta" },
        },
      ],
    });
    await waitForCliUsage(app, ["source-go", "source-beta"]);

    const { id: teamId } = await createTeam(app, {
      name: "Replace usage team",
      cli: app.cliId,
      roles: [
        {
          name: "Worker",
          candidate: {
            cli: "consumer-a",
            model: "opencode-go/model-1",
            minimum: "50",
          },
        },
      ],
      makeDefault: false,
    });
    const initial = await app.request("teams.read", { teamId });
    Object.assign(initial.saved.roles[0].candidates.medium[0], {
      minimumWindow: { minutes: 10080, name: "OpenCode Go" },
      paceMargin: "10",
      paceWindows: [{ minutes: 300, name: "OpenCode Go" }],
    });
    await app.request("teams.save", {
      teamId,
      baseVersion: initial.saved.version,
      definition: initial.saved,
    });

    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();

    const dialog = page.getByRole("dialog", {
      name: "Replace model",
      exact: true,
    });
    await page.getByRole("button", { name: "Replace model" }).click();
    await dialog.getByRole("combobox", { name: "From" }).click();
    await page
      .getByRole("option", { name: "Consumer A › opencode-go/model-1" })
      .click();
    await dialog.getByRole("combobox", { name: "To", exact: true }).click();
    const consumerB = page.getByRole("group", {
      name: "Consumer B",
      exact: true,
    });
    await consumerB
      .getByRole("button", {
        name: "Expand provider Consumer B › opencode-go",
        exact: true,
      })
      .click();
    await consumerB
      .getByRole("option", { name: "model-1", exact: true })
      .click();

    await expect(dialog.getByText("Usage settings → None")).toHaveCount(0);
    await expect(dialog.getByText(/^Usage: /)).toHaveCount(0);
    await dialog.getByRole("button", { name: "Replace 1 and save" }).click();
    await expect(dialog).toBeHidden();

    const afterSamePool = (await app.request("teams.read", { teamId })).saved
      .roles[0].candidates.medium[0];
    expect(afterSamePool).toMatchObject({
      cli: "consumer-b",
      model: "opencode-go/model-1",
      minimum: "50",
      minimumWindow: { minutes: 10080, name: "OpenCode Go" },
      paceMargin: "10",
      paceWindows: [{ minutes: 300, name: "OpenCode Go" }],
    });

    await page.getByRole("button", { name: "Replace model" }).click();
    await dialog.getByRole("combobox", { name: "From" }).click();
    await page
      .getByRole("option", { name: "Consumer B › opencode-go/model-1" })
      .click();
    await dialog.getByRole("combobox", { name: "To", exact: true }).click();
    await consumerB
      .getByRole("button", {
        name: "Expand provider Consumer B › beta",
        exact: true,
      })
      .click();
    await consumerB
      .getByRole("option", { name: "model-1", exact: true })
      .click();

    await expect(
      dialog.getByText("Usage: OpenCode Go → Source Beta", { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText("Usage windows → Auto", { exact: true }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Replace 1 and save" }).click();
    await expect(dialog).toBeHidden();

    const afterDifferentPool = (await app.request("teams.read", { teamId }))
      .saved.roles[0].candidates.medium[0];
    expect(afterDifferentPool).toMatchObject({
      cli: "consumer-b",
      model: "beta/model-1",
      minimum: "50",
      paceMargin: "10",
    });
    expect(afterDifferentPool.minimumWindow).toBeUndefined();
    expect(afterDifferentPool.paceWindows).toBeUndefined();
  },
);

test(
  "待機中候補が別CLIの枠で待つときBoardは利用枠を常時表示せず待機理由に枠名を出し、非表示でもTeam候補の利用枠を残す",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await saveCliWithUsage(app, {
      id: "source-go",
      name: "OpenCode",
      windows: [{ name: "OpenCode Go", remaining: 10, minutes: 300 }],
      usageGroups: ["OpenCode Go"],
      usageNamedGroupsOnly: true,
    });
    await saveConsumerCli(app, {
      id: "consumer-a",
      name: "Consumer A",
      models: ["opencode-go/model-1"],
      usageMappings: [
        {
          kind: "provider",
          name: "opencode-go",
          target: { cli: "source-go", windowName: "OpenCode Go" },
        },
      ],
    });
    await saveConsumerCli(app, {
      id: "consumer-b",
      name: "Consumer B",
      models: ["opencode-go/model-1"],
      usageMappings: [
        {
          kind: "provider",
          name: "opencode-go",
          target: { cli: "source-go", windowName: "OpenCode Go" },
        },
      ],
    });
    await waitForCliUsage(app, ["source-go"]);

    const { id: teamId } = await createTeam(app, {
      name: "Board usage team",
      cli: app.cliId,
      roles: [
        {
          name: "Worker",
          candidate: {
            cli: "consumer-a",
            model: "opencode-go/model-1",
            minimum: "80",
          },
        },
      ],
      makeDefault: false,
    });
    const read = await app.request("teams.read", { teamId });
    read.saved.roles[0].candidates.medium.push({
      id: "second",
      cli: "consumer-b",
      model: "opencode-go/model-1",
      tools: [],
      minimum: "80",
    });
    await app.request("teams.save", {
      teamId,
      baseVersion: read.saved.version,
      definition: read.saved,
    });

    await app.open(page);
    await openFolder(page, app);
    const statusBar = page.locator(".status-bar");
    await expect(
      statusBar.getByRole("button", { name: /OpenCode usage/ }),
    ).toBeVisible();

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Board usage team", exact: true })
      .click();
    const parentId = await terminalId(visibleTerminal(page));
    await app.terminalText(parentId, "ACTOR_PROMPT:");

    await sendLine(
      visibleTerminal(page),
      JSON.stringify({
        id: "wait-task",
        command: [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "Waiting on shared quota",
          "--worktree",
          "parent",
          "--body",
          "Wait until quota recovers.",
        ],
      }),
    );
    const result = await app.terminalText(
      parentId,
      /ACTOR_RESULT:wait-task:.*\r?\n/,
    );
    expect(result).toContain('"ok":true');

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-board"]').click();

    const board = page.locator('[data-iori-view="board"]');
    await expect(board.locator("[data-iori-usage]")).toHaveCount(0);
    const waitingRow = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Waiting on shared quota" });
    await expect(waitingRow).toContainText("OpenCode Go 5h below 80% minimum");

    await app.request("cli.hidden.set", { cliId: "source-go", hidden: true });
    await expect(
      statusBar.getByRole("button", { name: /OpenCode usage/ }),
    ).toHaveCount(0);
    await expect(board.locator("[data-iori-usage]")).toHaveCount(0);
    await expect(waitingRow).toContainText("OpenCode Go 5h below 80% minimum");

    await expect(page.getByRole("region", { name: "Attention" })).toContainText(
      "No candidate",
    );
    const attention = page.locator('[data-iori-action="attention-open"]');
    await expect(attention).toContainText("1");
    await attention.click();
    await page
      .getByRole("dialog")
      .getByRole("article")
      .getByRole("button", { name: /Waiting on shared quota/ })
      .click();
    await page.getByRole("button", { name: "Worker", exact: true }).click();
    const candidateUsage = page
      .getByRole("region", { name: "Candidates" })
      .locator('[data-iori-usage="source-go"]');
    await expect(candidateUsage).toHaveCount(2);
    await expect(candidateUsage.first()).toContainText("Usage for OpenCode");
    await expect(candidateUsage.first()).not.toContainText(
      "Usage for OpenCode Go",
    );
    await expect(candidateUsage.first()).toContainText(
      "OpenCode Go 5h 90% used",
    );
  },
);
