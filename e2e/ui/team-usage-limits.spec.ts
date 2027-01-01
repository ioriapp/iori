import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { limitKey } from "../../packages/protocol/src/index.ts";
import { createTeam } from "./fixtures/journeys.ts";
import {
  expect,
  sendLine,
  terminalId,
  test,
  visibleTerminal,
  waitForCliUsage,
  type App,
} from "./fixtures/test.ts";

test.use({ locale: "ja-JP" });

const scriptedCli = fileURLToPath(
  new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
);

type UsageWindow = {
  name?: string;
  remaining: number;
  minutes: number;
  modelPatterns?: string[];
  modelLabels?: string[];
};

type UsageMapping = {
  kind: "all" | "provider" | "model";
  name: string;
  target: { cli: string; windowName?: string } | null;
};

async function saveCliWithUsage(
  app: App,
  {
    id,
    name,
    windows,
    usageGroups,
    usageNamedGroupsOnly,
    models,
    usageMappings,
  }: {
    id: string;
    name: string;
    windows: UsageWindow[];
    usageGroups?: string[];
    usageNamedGroupsOnly?: boolean;
    models?: string[];
    usageMappings?: UsageMapping[];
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
      command: { shell: `'${process.execPath}' '${scriptedCli}'` },
      usage: { script: "usage.mjs" },
      ...(models ? { models: { candidates: models } } : {}),
      ...(usageGroups ? { usageGroups } : {}),
      ...(usageNamedGroupsOnly ? { usageNamedGroupsOnly: true } : {}),
      ...(usageMappings ? { usageMappings } : {}),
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
    usageMappings?: UsageMapping[];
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

async function openFolder(page: Page, app: App) {
  await page
    .getByRole("button", { name: "フォルダーを追加", exact: true })
    .click();
  const picker = page.locator('[data-iori-view="folder-picker"]');
  const add = picker.locator('[data-iori-action="folder-open"]');
  const recent = picker.getByRole("tab", {
    name: "最近使ったフォルダー",
    exact: true,
  });
  await expect(add.or(recent)).toBeEnabled();
  await picker
    .getByRole("combobox", { name: "フォルダーのパス", exact: true })
    .or(
      picker.getByRole("searchbox", {
        name: "最近使ったフォルダーを検索",
        exact: true,
      }),
    )
    .fill(app.folder);
  await add.click();
  await expect(
    page.locator("[data-iori-current-worktree-path]"),
  ).toHaveAttribute("data-iori-current-worktree-path", app.folder);
}

const namedWindows: UsageWindow[] = [
  {
    name: "Claude and GPT models",
    modelPatterns: ["*claude*opus*5*5*", "*claude*sonnet*5*5*"],
    modelLabels: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
    remaining: 80,
    minutes: 10080,
  },
  {
    name: "Gemini Models",
    modelPatterns: ["*gemini*4*neon*"],
    modelLabels: ["Gemini 4 Neon"],
    remaining: 90,
    minutes: 10080,
  },
];

const namedModels = [
  "claude-opus-5-5-high",
  "claude-opus-5-5-medium",
  "gemini-4-neon-high",
];

test(
  "Teamの履歴で選んだバージョンの残量の下限と消費ペースを役割の候補だけに表示する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const weekly = { name: "Weekly", minutes: 10080 };
    const { id } = await createTeam(app, {
      name: "Usage history",
      makeDefault: false,
      roles: [{ name: "Worker", candidate: { model: "atlas" } }],
    });
    const { saved } = await app.request("teams.read", { teamId: id });
    const candidates = saved.roles[0].candidates;
    const [atlasDefault] = candidates.medium;
    candidates.medium = [
      {
        ...atlasDefault,
        minimum: "20",
        minimumWindow: weekly,
        paceMargin: "10",
        paceWindows: [{ minutes: 300 }, weekly],
      },
      {
        ...atlasDefault,
        id: "second",
        model: "nova",
        minimum: "30",
        paceMargin: "0",
      },
    ];
    const configured = await app.request("teams.save", {
      teamId: id,
      baseVersion: saved.version,
      definition: saved,
    });
    assert("saved" in configured);
    candidates.medium[0] = atlasDefault;
    await app.request("teams.save", {
      teamId: id,
      baseVersion: configured.saved.version,
      definition: saved,
    });

    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    await page
      .getByRole("button", { name: /Usage history バージョン/ })
      .click();
    await page.getByRole("button", { name: "履歴", exact: true }).click();
    const history = page.getByRole("dialog", { name: "Teamの履歴" });
    const atlas = history.getByRole("paragraph").filter({ hasText: "› atlas" });
    await history.getByRole("button", { name: /^バージョン2\b/ }).click();
    await expect(atlas).toContainText(
      "許可: 指定なし・残量の下限: 20% (Weekly 7d)・消費ペース: +10% (5h・Weekly 7d)",
    );
    await expect(
      history.getByRole("paragraph").filter({ hasText: "› nova" }),
    ).toHaveText(/残量の下限: 30%・消費ペース: \+0%$/);
    const parent = history.getByRole("paragraph").filter({ hasText: "› 既定" });
    await expect(parent).toBeVisible();
    await expect(parent).not.toContainText(/残量の下限|消費ペース/);
    await history.getByRole("button", { name: /^バージョン3\b/ }).click();
    await expect(atlas).toContainText("残量の下限: なし・消費ペース: なし");
  },
);

test(
  "AI Agentsで利用枠の同時実行上限を保存し、再読み込み後も保持し、×で無制限に戻しても枠行を残す。名前なし枠を参照するCLIの行には所有CLIの名前を示す",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await saveCliWithUsage(app, {
      id: "usage-ag",
      name: "Antigravity CLI",
      windows: namedWindows,
      usageNamedGroupsOnly: true,
      models: namedModels,
    });
    await saveCliWithUsage(app, {
      id: "usage-a",
      name: "Codex",
      windows: [{ remaining: 80, minutes: 300 }],
      models: ["gpt-5.4"],
    });
    await saveConsumerCli(app, {
      id: "usage-b",
      name: "Pi",
      models: ["openai-codex/gpt-5.4"],
      usageMappings: [
        {
          kind: "provider",
          name: "openai-codex",
          target: { cli: "usage-a" },
        },
      ],
    });
    await waitForCliUsage(app, ["usage-ag", "usage-a"]);

    const openCli = async (cliId: string) => {
      await page
        .getByRole("button", { name: "AI Agents/Teams", exact: true })
        .click();
      const row = page.locator(`[data-iori-cli-row="${cliId}"]`);
      await row.getByRole("button", { name: /ユーザー定義/ }).click();
      return row;
    };

    await app.open(page);
    const agRow = await openCli("usage-ag");
    await expect(
      agRow.getByText("同時実行の上限", { exact: true }),
    ).toBeVisible();
    await expect(agRow.getByText("利用枠", { exact: true })).toBeVisible();
    await expect(
      agRow.getByText("プロバイダー・モデル", { exact: true }),
    ).toBeVisible();

    const claudePool = agRow.locator(
      '[data-iori-usage-limit-pool="Claude and GPT models"]',
    );
    await expect(claudePool).toBeVisible();
    await expect(claudePool).toContainText("Claude and GPT models");
    await expect(claudePool).toContainText(
      "Claude Opus 5.5・Claude Sonnet 5.5",
    );
    const geminiPool = agRow.locator(
      '[data-iori-usage-limit-pool="Gemini Models"]',
    );
    await expect(geminiPool).toBeVisible();
    await expect(geminiPool).toContainText("Gemini 4 Neon");

    const claudeLimit = agRow.getByRole("spinbutton", {
      name: "Antigravity CLI Claude and GPT models",
      exact: true,
    });
    await expect(claudeLimit).toHaveValue("");
    await claudeLimit.fill("1");
    await agRow.locator('[data-iori-action="save-cli-settings"]').click();
    await expect(agRow.locator('[data-iori-state="saved"]')).toBeVisible();
    const key = limitKey("usage-ag", "usage", "Claude and GPT models");
    expect((await app.request("teams.list", {})).limits[key]).toBe("1");

    await page.reload();
    const reloaded = await openCli("usage-ag");
    const reloadedLimit = reloaded.getByRole("spinbutton", {
      name: "Antigravity CLI Claude and GPT models",
      exact: true,
    });
    await expect(reloadedLimit).toHaveValue("1");

    await reloaded
      .getByRole("button", {
        name: "上限を削除 Antigravity CLI › Claude and GPT models",
        exact: true,
      })
      .click();
    await expect(reloadedLimit).toHaveValue("");
    await expect(
      reloaded.locator('[data-iori-usage-limit-pool="Claude and GPT models"]'),
    ).toBeVisible();
    await reloaded.locator('[data-iori-action="save-cli-settings"]').click();
    await expect(reloaded.locator('[data-iori-state="saved"]')).toBeVisible();
    expect((await app.request("teams.list", {})).limits[key]).toBeUndefined();

    const unnamedRow = await openCli("usage-a");
    const unnamedPool = unnamedRow.locator('[data-iori-usage-limit-pool=""]');
    await expect(unnamedPool).toBeVisible();
    await expect(unnamedPool).toContainText("Codexの利用枠");
  },
);

test(
  "利用枠の上限で待機した子はBoardとサイドバーに利用枠の待機理由を出し、候補行のHostの上限から所有CLIのAI Agentsの欄へ移る",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await saveCliWithUsage(app, {
      id: "usage-ag",
      name: "Antigravity CLI",
      windows: namedWindows,
      usageNamedGroupsOnly: true,
      models: namedModels,
    });
    await saveConsumerCli(app, {
      id: "consumer",
      name: "Consumer CLI",
      models: ["anthropic/claude-opus-5-5-high"],
      usageMappings: [
        {
          kind: "provider",
          name: "anthropic",
          target: { cli: "usage-ag", windowName: "Claude and GPT models" },
        },
      ],
    });
    await waitForCliUsage(app, ["usage-ag"]);
    const { id: teamId } = await createTeam(app, {
      name: "Usage limit team",
      cli: app.cliId,
      roles: [
        {
          name: "Worker",
          candidate: {
            cli: "consumer",
            model: "anthropic/claude-opus-5-5-high",
            minimum: "",
          },
        },
      ],
    });
    await app.request("teams.settings", {
      defaultTeam: teamId,
      limits: {
        [limitKey("usage-ag", "usage", "Claude and GPT models")]: "1",
      },
    });

    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "新しいタブ", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Usage limit team", exact: true })
      .click();
    const parentTerminal = visibleTerminal(page);
    const parentId = await terminalId(parentTerminal);
    await app.terminalText(parentId, "ACTOR_PROMPT:");

    await sendLine(
      parentTerminal,
      JSON.stringify({
        id: "running",
        command: [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "Running child",
          "--worktree",
          "parent",
          "--body",
          "Work.",
        ],
      }),
    );
    const runningResult = await app.terminalText(
      parentId,
      /ACTOR_RESULT:running:.*\r?\n/,
    );
    expect(runningResult).toContain('"ok":true');
    await page.locator('[data-iori-action="board-children-toggle"]').click();
    await expect(
      page.locator("[data-iori-child-id]").filter({ hasText: "Running child" }),
    ).toHaveAttribute("data-iori-child-state", "running");

    await sendLine(
      visibleTerminal(page),
      JSON.stringify({
        id: "waiting",
        command: [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "Waiting child",
          "--worktree",
          "parent",
          "--body",
          "Wait.",
        ],
      }),
    );
    const waitingResult = await app.terminalText(
      parentId,
      /ACTOR_RESULT:waiting:.*\r?\n/,
    );
    expect(waitingResult).toContain('"ok":true');
    expect(waitingResult).toMatch(/"waiting":"capacity"/);

    const waitingChild = page
      .locator("[data-iori-child-id]")
      .filter({ hasText: "Waiting child" });
    await expect(waitingChild).toHaveAttribute(
      "data-iori-child-state",
      "waiting",
    );
    await expect(waitingChild).toContainText(
      "同時実行の上限: Claude and GPT models 1/1",
    );
    await expect(waitingChild).not.toContainText("同時実行の上限: Worker");

    await page.getByRole("button", { name: "新しいタブ", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-board"]').click();
    const waitingBoardRow = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Waiting child" });
    await expect(waitingBoardRow).toContainText(
      "同時実行の上限: Claude and GPT models 1/1",
    );
    await expect(waitingBoardRow).not.toContainText("同時実行の上限: Worker");

    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    await page
      .locator(`.team-list-open[data-iori-team-id="${teamId}"]`)
      .click();
    await page.getByRole("button", { name: "Worker", exact: true }).click();
    const candidates = page.getByRole("region", { name: "候補" });
    const hostLimits = candidates.getByRole("button", {
      name: "Hostの上限を表示",
    });
    await expect(hostLimits).toHaveCount(1);
    await expect(hostLimits).toContainText(
      "Hostの上限 Claude and GPT models 1",
    );
    await hostLimits.click();
    await expect(page.getByRole("region", { name: "候補" })).toHaveCount(0);
    const ownerRow = page.locator('[data-iori-cli-row="usage-ag"]');
    await expect(
      ownerRow.locator('[data-iori-usage-limit-pool="Claude and GPT models"]'),
    ).toBeVisible();
    await expect(
      ownerRow.getByRole("spinbutton", {
        name: "Antigravity CLI Claude and GPT models",
        exact: true,
      }),
    ).toHaveValue("1");
  },
);
