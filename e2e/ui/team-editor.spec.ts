import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { type Candidate, limitKey } from "../../packages/protocol/src/index.ts";
import { createTeam } from "./fixtures/journeys.ts";
import {
  type App,
  test,
  expect,
  openFolder,
  visibleTerminal,
  terminalId,
} from "./fixtures/test.ts";

// Wait until the pending save has finished and the saved team is no longer dirty.
async function expectSaveCompleted(save: Locator) {
  await expect(save).not.toHaveAttribute("aria-busy", "true");
  await expect(save).toBeDisabled();
}

test(
  "スマホで役割の候補を展開してモデルを変更し、増加ボタンで同時実行の上限を1増やせる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await app.request("cli.definition.simple", {
      simple: {
        name: "worker-cli",
        command: "node --version",
        modelArgument: "--model",
        models: ["standard", "fast"],
      },
    });
    await createTeam(app, {
      name: "Mobile team",
      roles: [
        { name: "Worker", candidate: { cli: "worker-cli", model: "standard" } },
      ],
    });
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .tap();
    await page.getByRole("button", { name: "Mobile team", exact: true }).tap();
    await page.getByRole("button", { name: "Worker", exact: true }).tap();

    const candidates = page.getByRole("region", { name: "Candidates" });
    await candidates
      .getByRole("button", { name: "worker-cli › standard", exact: true })
      .tap();
    const model = candidates.getByRole("combobox", { name: /^CLI and model:/ });
    await model.tap();
    await page.getByRole("option", { name: "worker-cli › fast" }).tap();
    await expect(model).toContainText("worker-cli › fast");

    await page.getByRole("button", { name: "Advanced settings" }).tap();
    const limit = page.getByRole("spinbutton", { name: "Concurrency limit" });
    await limit.fill("2");
    await page
      .getByRole("button", { name: "Concurrency limit: Increase limit" })
      .tap();
    await expect(limit).toHaveValue("3");
  },
);

test(
  "横向きのスマホで新しいTeamの候補を末尾までスクロールして既存のTeamを選べる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await createTeam(app, { name: "Existing development", makeDefault: false });
    await page.setViewportSize({ width: 844, height: 390 });
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .tap();
    await page.getByRole("button", { name: "New team", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "New team" });
    const parent = dialog.getByRole("group", { name: "Orchestrator" });
    await expect(parent).toBeVisible();
    const search = dialog.getByRole("combobox").first();
    await search.fill("xxxxxxxxxxx");
    await expect(
      dialog.getByRole("button", { name: "Create", exact: true }),
    ).toBeDisabled();
    await search.clear();
    await dialog
      .getByRole("option", { name: "Development", exact: true })
      .hover();
    await page.mouse.wheel(0, 390);
    const existing = dialog.getByRole("option", {
      name: "Existing development",
    });
    await expect(existing).toBeInViewport({ ratio: 1 });
    await existing.tap();
    await expect(parent).toBeHidden();
  },
);

test(
  "狭い画面で文字を拡大してもCLIの追加方法がすべて収まりファイルのアップロードを選べる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 320, height: 550 });
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).tap();
    await page.getByRole("button", { name: "Display", exact: true }).tap();
    const increase = page.getByRole("button", { name: "Increase text size" });
    for (let i = 0; i < 8; i++) await increase.tap();
    await expect(increase).toBeDisabled();
    await page.getByRole("button", { name: "Close", exact: true }).tap();
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .tap();
    await page.getByRole("button", { name: "AI Agents", exact: true }).tap();
    await page.getByRole("button", { name: "Add CLI", exact: true }).tap();
    const methods = page.getByRole("radiogroup", { name: "Add method" });
    await methods.scrollIntoViewIfNeeded();
    for (const name of ["Name and command", "JSON", "Upload file"]) {
      await expect(methods.getByRole("radio", { name })).toBeInViewport({
        ratio: 1,
      });
    }
    const upload = methods.getByRole("radio", { name: "Upload file" });
    await upload.tap();
    await expect(upload).toBeChecked();
  },
);

test(
  "役割の名前を重複させると保存できず、修正後に保存できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const { saved } = await app.request("teams.create", {
      template: "development",
      language: "en",
    });
    await page.setViewportSize({ width: 1024, height: 768 });
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    await page.getByRole("button", { name: /Development .*Version/ }).click();
    await page
      .getByRole("button", { name: saved.roles[0]!.name, exact: true })
      .click();
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    await name.fill(saved.roles[1]!.name);
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    await expect(page.getByRole("alert")).toContainText(
      "Enter a different name for each role.",
    );
    await name.fill("Review documentation");
    await save.click();
    await expectSaveCompleted(save);
  },
);

test(
  "チームを編集して保存し保存の競合を解決する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const saved = await createTeam(app, {
      name: "Editor team",
      roles: [],
      makeDefault: false,
    });
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    await page.getByRole("button", { name: /Editor team Version/ }).click();
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    await name.fill("Edited team");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expectSaveCompleted(
      page.getByRole("button", { name: "Save", exact: true }),
    );
    await name.fill("My changes");
    const current = await app.request("teams.read", { teamId: saved.id });
    await app.request("teams.save", {
      teamId: saved.id,
      definition: { ...current.saved, name: "Other changes" },
      baseVersion: current.saved.version,
    });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const dialog = page.getByRole("dialog", {
      name: "This team has changed.",
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Changed Name");
    await dialog.getByRole("button", { name: "Reload", exact: true }).click();
    await expect(name).toHaveValue("Other changes");
  },
);

test(
  "削除されたTeamの下書きが再読み込み後も残り、変更を破棄する前の確認から新しいTeamとして保存できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { id } = await createTeam(app, {
      name: "Draft team",
      makeDefault: false,
    });
    const openTeam = async () => {
      await page
        .getByRole("button", { name: "AI Agents/Teams", exact: true })
        .click();
      await page.getByRole("button", { name: "Teams", exact: true }).click();
      await page.getByRole("button", { name: /Draft team.*Version/ }).click();
    };
    await app.open(page);
    await openTeam();
    const description = page.getByRole("textbox", { name: "Description" });
    await description.fill("Keep my draft.");
    await app.request("teams.delete", { teamId: id });
    await page.reload();
    await openTeam();
    await expect(description).toHaveValue("Keep my draft.");
    await page
      .getByRole("button", { name: "Discard changes", exact: true })
      .click();
    const conflict = page.getByRole("dialog", {
      name: "This team was deleted.",
    });
    await conflict.getByRole("button", { name: "Save as New Team" }).click();
    await expect(conflict).toBeHidden();
    await expect(description).toHaveValue("Keep my draft.");
    await expect(
      page.getByRole("button", { name: "Save", exact: true }),
    ).toBeDisabled();
    const { teams } = await app.request("teams.list", {});
    expect(teams).toMatchObject([
      { saved: { name: "Draft team", description: "Keep my draft." } },
    ]);
  },
);

test(
  "別のTeamやAutomationsに移動してもTeamごとに履歴メモの下書きを保持する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    for (const name of ["Design", "Review"])
      await createTeam(app, { name, makeDefault: false });
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    const history = page.getByRole("dialog", { name: "Team history" });
    const openHistory = async (team: string) => {
      await page.getByRole("button", { name: "Teams", exact: true }).click();
      await page.getByRole("button", { name: `${team} Version` }).click();
      await page.getByRole("button", { name: "History", exact: true }).click();
    };
    const memo = history.getByRole("textbox", { name: "Version 1 Memo" });
    const close = history.getByRole("button", { name: "Close", exact: true });
    for (const team of ["Design", "Review"]) {
      await openHistory(team);
      await history.getByRole("button", { name: "Add memo" }).click();
      await memo.fill(`${team} notes`);
      await close.click();
    }
    await page
      .getByRole("button", { name: "Automations", exact: true })
      .click();
    await openHistory("Design");
    await expect(memo).toHaveValue("Design notes");
    await history.getByRole("button", { name: "Cancel", exact: true }).click();
    await close.click();
    await openHistory("Review");
    await expect(memo).toHaveValue("Review notes");
  },
);

test(
  "履歴を開いた時点のメモを読み込み、更新後もチームの下書きを残す",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { id } = await createTeam(app, {
      name: "Memo team",
      makeDefault: false,
    });
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    await page.getByRole("button", { name: /Memo team Version/ }).click();
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    await name.fill("Draft team name");
    await app.request("teams.memo", {
      teamId: id,
      version: 1,
      memo: "From another device",
    });
    await page.getByRole("button", { name: "History", exact: true }).click();
    const history = page.getByRole("dialog", { name: "Team history" });
    const version = history.getByRole("button", { name: /^Version 1\b/ });
    await expect(version).toContainText("From another device");
    await history.getByRole("button", { name: "Edit memo" }).click();
    await history
      .getByRole("textbox", { name: "Version 1 Memo" })
      .fill("Updated memo");
    await history.getByRole("button", { name: "Save memo" }).click();
    await expect(version).toContainText("Updated memo");
    await history.getByRole("button", { name: "Close", exact: true }).click();
    await expect(name).toHaveValue("Draft team name");
    await expect(
      page.getByRole("button", { name: "Save", exact: true }),
    ).toBeEnabled();
  },
);

test(
  "履歴を閉じてもメモの下書きが残り、メモの編集中にチームを復元できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { id } = await createTeam(app, {
      name: "Review team",
      makeDefault: false,
    });
    const { saved } = await app.request("teams.read", { teamId: id });
    await app.request("teams.save", {
      teamId: id,
      baseVersion: saved.version,
      definition: { ...saved, name: "Updated review team" },
    });
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    await page
      .getByRole("button", { name: /Updated review team Version/ })
      .click();
    const history = page.getByRole("dialog", { name: "Team history" });
    const openOriginal = async () => {
      await page.getByRole("button", { name: "History", exact: true }).click();
      await history.getByRole("button", { name: /^Version 1\b/ }).click();
    };
    await openOriginal();
    await expect(
      history.getByRole("heading", { name: "Review team", exact: true }),
    ).toBeVisible();
    await history.getByRole("button", { name: "Add memo" }).click();
    const restore = history.getByRole("button", {
      name: "Restore this version",
    });
    await expect(restore).toBeEnabled();
    const memo = history.getByRole("textbox", { name: "Version 1 Memo" });
    await memo.fill("Original review workflow");
    await history.getByRole("button", { name: "Close", exact: true }).click();
    await openOriginal();
    await expect(memo).toHaveValue("Original review workflow");
    await expect(
      history.getByRole("heading", { name: "Review team", exact: true }),
    ).toBeVisible();
    await restore.click();
    await expect(history).toBeHidden();
    await expect(
      page.getByRole("textbox", { name: "Name", exact: true }),
    ).toHaveValue("Review team");
  },
);

test(
  "AI Agentsの設定を編集してTeamsに移動するときに確認画面から保存できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page
      .getByRole("button", {
        name: `${app.cliId} User definition`,
        exact: true,
      })
      .click();
    await page
      .getByRole("spinbutton", { name: `${app.cliId} All models`, exact: true })
      .fill("3");
    const key = limitKey("pi", "cli");
    await app.request("teams.settings", {
      defaultTeam: "",
      limits: { [key]: "2" },
    });
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Save changes?" });
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Replace model", exact: true }),
    ).toBeVisible();
    expect(
      (await app.request("teams.list", {})).limits[limitKey(app.cliId, "cli")],
    ).toBe("3");
    expect((await app.request("teams.list", {})).limits[key]).toBe("2");
  },
);

test(
  "モデルの一覧が無い CLI を『既定』で候補に追加して保存する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const script = fileURLToPath(
      new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
    );
    await app.request("cli.definition.simple", {
      simple: {
        name: "no-models-cli",
        command: `'${process.execPath}' '${script}'`,
        modelArgument: "",
        models: [],
      },
    });
    const saved = await createTeam(app, {
      name: "Default model team",
      roles: [{ name: "Worker" }],
      makeDefault: false,
    });
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    await page
      .getByRole("button", { name: /Default model team Version/ })
      .click();
    await page.getByRole("button", { name: "Worker", exact: true }).click();
    await page
      .getByRole("button", { name: "Add candidate", exact: true })
      .click();
    await page
      .getByRole("option", { name: "no-models-cli › Default", exact: true })
      .click();
    await expect(
      page.getByRole("combobox", {
        name: "CLI and model: no-models-cli › Default",
        exact: true,
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expectSaveCompleted(
      page.getByRole("button", { name: "Save", exact: true }),
    );
    const current = await app.request("teams.read", { teamId: saved.id });
    expect(
      current.saved.roles[0].candidates.medium.some(
        (candidate) =>
          candidate.cli === "no-models-cli" && candidate.model === "",
      ),
    ).toBe(true);
  },
);

type WorkerCandidate = Pick<Candidate, "cli" | "model" | "options">;

async function openWorkerCandidate(
  page: Page,
  app: App,
  candidate: WorkerCandidate,
) {
  await createTeam(app, {
    name: "Candidate team",
    roles: [{ name: "Worker", candidate }],
    makeDefault: false,
  });
  const openWorker = async () => {
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    await page.getByRole("button", { name: /Candidate team Version/ }).click();
    await page.getByRole("button", { name: "Worker", exact: true }).click();
  };
  const model = page.getByRole("combobox", { name: /^CLI and model:/ });
  const saveAndReload = async () => {
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    await expectSaveCompleted(save);
    await page.reload();
    await openWorker();
  };
  const speed = page.getByRole("combobox", { name: "Speed", exact: true });
  const saveSpeed = async (option: string) => {
    await speed.click();
    await page.getByRole("option", { name: option, exact: true }).click();
    await saveAndReload();
    await expect(speed).toContainText(option);
  };
  await app.open(page);
  await openWorker();
  return { model, speed, saveSpeed, saveAndReload };
}

async function installOptionClis(app: App) {
  const bin = join(dirname(app.folder), "bin");
  await writeFile(
    join(bin, "codex"),
    `#!/usr/bin/env node
import { createInterface } from "node:readline";
if (process.argv.includes("--version")) console.log("codex-cli 0.100.0");
else if (process.argv.includes("app-server")) {
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method } = JSON.parse(line);
    if (id == null) continue;
    const data = ["gpt-5", "gpt-5.1"].map(model => ({ model, supportedReasoningEfforts: [] }));
    console.log(JSON.stringify({ id, result: method === "model/list" ? { data } : {} }));
  }
}`,
    { mode: 0o755 },
  );
  await writeFile(
    join(bin, "grok"),
    `#!/usr/bin/env node
if (process.argv.includes("--version")) console.log("grok 2.0");
else if (process.argv.includes("models")) console.log("Available models:\\n  - grok-4.7");`,
    { mode: 0o755 },
  );
}

test(
  "候補のWeb検索を同じCLIのモデル変更後も保ち、別のCLIの複数のオプションを保存して解除できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await installOptionClis(app);
    const { model, saveAndReload } = await openWorkerCandidate(page, app, {
      cli: "codex",
      model: "gpt-5",
    });
    const select = async (name: string, value: string) => {
      await page.getByRole("combobox", { name, exact: true }).click();
      await page.getByRole("option", { name: value, exact: true }).click();
    };
    const search = page.getByRole("combobox", {
      name: "Web search",
      exact: true,
    });
    await select("Web search", "live");
    await saveAndReload();
    await expect(search).toContainText("live");
    await model.click();
    await page
      .getByRole("option", { name: "Codex › gpt-5.1", exact: true })
      .click();
    await expect(model).toContainText("gpt-5.1");
    await expect(search).toContainText("live");
    await model.click();
    await page
      .getByRole("option", { name: "Grok Build › grok-4.7", exact: true })
      .click();
    const options = page.getByRole("button", { name: /^Options:/ });
    await expect(options).toHaveAccessibleName("Options: Not specified");
    await options.click();
    await expect(
      page.getByText("Grok Build · Options", { exact: true }),
    ).toBeVisible();
    await select("Web search and fetch", "Disabled");
    await select("Subagents", "Disabled");
    await page.keyboard.press("Escape");
    const summary = "Options: Web search and fetch Disabled · +1 more";
    await expect(options).toHaveAccessibleName(summary);
    await saveAndReload();
    await expect(options).toHaveAccessibleName(summary);
    await options.click();
    for (const name of ["Web search and fetch", "Subagents"]) {
      await expect(page.getByRole("combobox", { name })).toContainText(
        "Disabled",
      );
      await select(name, "Not specified");
    }
    await page.keyboard.press("Escape");
    await expect(options).toHaveAccessibleName("Options: Not specified");
    await saveAndReload();
    await expect(options).toHaveAccessibleName("Options: Not specified");
  },
);

test(
  "別のCLIへの一括置換でWeb検索の解除を表示し、手動で選んだ候補を置換できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await installOptionClis(app);
    const { model } = await openWorkerCandidate(page, app, {
      cli: "codex",
      model: "gpt-5",
      options: { webSearch: "disabled" },
    });
    await expect(
      page.getByRole("combobox", { name: "Web search" }),
    ).toContainText("Disabled");
    await page.getByRole("button", { name: "Candidate actions" }).click();
    await page.getByRole("menuitem", { name: "Replace model" }).click();
    const dialog = page.getByRole("dialog", {
      name: "Replace model",
      exact: true,
    });
    await dialog.getByRole("combobox", { name: "To", exact: true }).click();
    await page
      .getByRole("option", { name: "Grok Build › grok-4.7", exact: true })
      .click();
    const note = "Web search: Disabled → Not specified";
    await expect(dialog.getByText(note, { exact: true })).toBeVisible();
    const row = dialog.getByRole("checkbox", { name: note });
    await expect(row).not.toBeChecked();
    await row.check();
    await dialog
      .getByRole("button", { name: "Replace 1 (apply to draft)" })
      .click();
    await expect(model).toHaveText("Grok Build › grok-4.7");
    await expect(
      page.getByRole("button", { name: "Options: Not specified" }),
    ).toBeVisible();
  },
);

test(
  "スマホの折りたたんだ候補には指定したCLIオプションだけを表示する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await installOptionClis(app);
    const candidate: WorkerCandidate = {
      cli: "grok",
      model: "grok-4.7",
      options: { subagents: "disabled" },
    };
    await createTeam(app, {
      name: "Mobile team",
      roles: [{ name: "Worker", candidate }],
    });
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .tap();
    await page.getByRole("button", { name: "Mobile team", exact: true }).tap();
    await page.getByRole("button", { name: "Worker", exact: true }).tap();
    const collapsed = page.getByRole("button", {
      name: "Grok Build › grok-4.7",
    });
    await expect(collapsed).toContainText("Subagents Disabled");
    await expect(collapsed).not.toContainText("Web search and fetch");
    await collapsed.tap();
    await expect(
      page.getByRole("button", { name: "Options: Subagents Disabled" }),
    ).toBeVisible();
  },
);

test(
  "候補の速度を保存して再読み込みし、非対応モデルへ切り替えると速度が解除される",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await writeFile(
      join(dirname(app.folder), "bin", "claude"),
      `#!/usr/bin/env node
import { createInterface } from "node:readline";
if (process.argv.includes("--version")) console.log("2.1.0 (Claude Code)");
else if (process.argv.includes("--input-format")) {
  for await (const line of createInterface({ input: process.stdin })) {
    const message = JSON.parse(line);
    if (message.request?.subtype !== "initialize") continue;
    const models = [
      { value: "opus", displayName: "Opus", supportsFastMode: true },
      { value: "sonnet", displayName: "Sonnet" },
    ];
    console.log(JSON.stringify({ type: "control_response", response: {
      request_id: message.request_id, subtype: "success", response: { models },
    } }));
  }
}`,
      { mode: 0o755 },
    );
    const { model, speed, saveSpeed, saveAndReload } =
      await openWorkerCandidate(page, app, { cli: "claude", model: "sonnet" });
    const chooseModel = async (name: string) => {
      await model.click();
      await page
        .getByRole("group", { name: "Claude Code", exact: true })
        .getByRole("option", { name: `Claude Code › ${name}`, exact: true })
        .click();
    };
    const heading = page.getByText("Speed", { exact: true });
    await expect(model).toContainText("Sonnet");
    await expect(heading).toBeHidden();
    await chooseModel("Opus");
    await expect(heading).toBeVisible();
    await expect(speed).toContainText("Not specified");
    await saveSpeed("Fast");
    await saveSpeed("Standard");
    await chooseModel("Sonnet");
    await expect(speed).toBeHidden();
    await expect(heading).toBeHidden();
    await saveAndReload();
    await expect(model).toContainText("Sonnet");
    await chooseModel("Opus");
    await expect(speed).toContainText("Not specified");
  },
);

test(
  "CLI 全体の速度を持つユーザー定義 CLI で既定とモデル切替の速度を保つ",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const script = fileURLToPath(
      new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
    );
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "global-speed",
        name: "global-speed",
        command: { shell: `'${process.execPath}' '${script}'` },
        models: { candidates: ["model-a", "model-b"] },
        launch: {
          serviceTiers: {
            priority: {
              name: "Priority",
              args: ["--service-tier", "priority"],
            },
          },
        },
      }),
    });
    const { model, speed, saveSpeed, saveAndReload } =
      await openWorkerCandidate(page, app, {
        cli: "global-speed",
        model: "",
      });
    const chooseModel = async (name: string) => {
      await model.click();
      await page
        .getByRole("group", { name: "global-speed", exact: true })
        .getByRole("option", { name: `global-speed › ${name}`, exact: true })
        .click();
    };
    await expect(model).toContainText("global-speed › Default");
    await expect(speed).toContainText("Not specified");
    await saveSpeed("Priority");
    await chooseModel("model-a");
    await expect(speed).toContainText("Priority");
    await chooseModel("model-b");
    await expect(speed).toContainText("Priority");
    await saveAndReload();
    await expect(model).toContainText("model-b");
    await expect(speed).toContainText("Priority");
  },
);

test(
  "omp で OpenAI の速度を保存し、Anthropic に切り替えると速度が解除される",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await writeFile(
      join(dirname(app.folder), "bin", "omp"),
      `#!/usr/bin/env node
if (process.argv.includes("--version")) console.log("omp 1.0.0");
else if (process.argv.slice(2).join(" ") === "models --json") {
  console.log(JSON.stringify({ models: [
    { selector: "openai-codex/gpt-6.3-astra", name: "GPT-6.3 Astra" },
    { selector: "anthropic/claude-opus-4-6", name: "Claude Opus 4.6" },
  ] }));
}`,
      { mode: 0o755 },
    );
    const { model, speed, saveSpeed, saveAndReload } =
      await openWorkerCandidate(page, app, { cli: "omp", model: "" });
    const chooseModel = async (provider: string, name: string) => {
      await model.click();
      const omp = page.getByRole("group", { name: "omp", exact: true });
      await omp
        .getByRole("button", { name: `Expand provider omp › ${provider}` })
        .click();
      await omp.getByRole("option", { name, exact: true }).click();
    };
    await expect(speed).toBeHidden();
    await chooseModel("openai-codex", "GPT-6.3 Astra");
    await expect(speed).toContainText("Not specified");
    await saveSpeed("priority");
    await chooseModel("anthropic", "Claude Opus 4.6");
    await expect(speed).toBeHidden();
    await saveAndReload();
    await expect(model).toContainText("Claude Opus 4.6");
    await expect(speed).toBeHidden();
    await chooseModel("openai-codex", "GPT-6.3 Astra");
    await expect(speed).toContainText("Not specified");
  },
);

test(
  "親の見守り設定を編集して保存し再表示で保たれる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const saved = await createTeam(app, {
      name: "Watch settings team",
      roles: [],
      makeDefault: false,
    });
    const openParentSettings = async () => {
      await page
        .getByRole("button", { name: "AI Agents/Teams", exact: true })
        .click();
      await page.getByRole("button", { name: "Teams", exact: true }).click();
      await page
        .getByRole("button", { name: /Watch settings team Version/ })
        .click();
      await page
        .getByRole("button", { name: "Orchestrator", exact: true })
        .click();
    };
    await app.open(page);
    await openParentSettings();

    const parentInput = page.getByRole("switch", {
      name: "Allow orchestrator input to children",
      exact: true,
    });
    const checkInterval = page.getByRole("switch", {
      name: "Check on working children",
      exact: true,
    });
    const backgroundReminder = page.getByRole("switch", {
      name: "Remind children waiting on background commands",
      exact: true,
    });
    const checkMinutes = page.getByRole("spinbutton", {
      name: "Check on working children: Interval in minutes",
      exact: true,
    });
    const save = page.getByRole("button", { name: "Save", exact: true });

    await expect(backgroundReminder).toBeChecked();
    await expect(
      page.getByRole("spinbutton", {
        name: "Remind children waiting on background commands: Interval in minutes",
        exact: true,
      }),
    ).toHaveValue("15");
    await expect(parentInput).not.toBeChecked();
    await expect(checkInterval).not.toBeChecked();

    await parentInput.click();
    await checkInterval.click();
    await expect(checkMinutes).toHaveValue("15");
    await save.click();
    await expectSaveCompleted(save);

    const afterEnable = await app.request("teams.read", { teamId: saved.id });
    expect(afterEnable.saved.parentInput).toBe(true);
    expect(afterEnable.saved.checkMinutes).toBe(15);

    await page.reload();
    await openParentSettings();
    await expect(parentInput).toBeChecked();
    await expect(checkInterval).toBeChecked();
    await expect(checkMinutes).toHaveValue("15");

    await parentInput.click();
    await checkInterval.click();
    await backgroundReminder.click();
    await save.click();
    await expectSaveCompleted(save);

    const afterDisable = await app.request("teams.read", { teamId: saved.id });
    expect("parentInput" in afterDisable.saved).toBe(false);
    expect("checkMinutes" in afterDisable.saved).toBe(false);
    expect(afterDisable.saved.backgroundWakeMinutes).toBe(0);
  },
);

// AC-14: テンプレートから作ったチームで親を設定し直さず会話を始められる。
test(
  "テンプレートの親に先頭のCLIが入り作成後すぐに会話を始められる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.request("cli.order.set", { order: [app.cliId] });
    await app.open(page);
    await openFolder(page, app);
    await page.locator('[data-iori-action="open-agents-teams"]').click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    await page
      .getByRole("button", { name: "New team", exact: true })
      .last()
      .click();
    const dialog = page.getByRole("dialog", { name: "New team", exact: true });
    await dialog
      .getByRole("option", { name: "Development", exact: true })
      .click();
    await expect(
      dialog.getByRole("combobox", {
        name: `CLI and model: ${app.cliId} › Default`,
        exact: true,
      }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page
      .getByRole("button", { name: "Orchestrator", exact: true })
      .click();
    await expect(
      page.getByRole("combobox", {
        name: `CLI and model: ${app.cliId} › Default`,
        exact: true,
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Worker", exact: true }).click();
    await expect(
      page.getByText(
        `No candidates. Runs with the orchestrator's settings (${app.cliId} › Default).`,
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Candidates are chosen from top to bottom, favoring those within the pace margin.",
        { exact: true },
      ),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: basename(app.folder), exact: true })
      .click();
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: /Development/ })
      .click();
    const terminal = visibleTerminal(page);
    await expect(terminal).toBeVisible();
    await app.terminalText(await terminalId(terminal), "ACTOR_READY");
  },
);

test(
  "ロール候補の利用枠をポップオーバーで設定して保存し再読み込み後も保持される",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const uploadId = randomUUID();
    const script = `console.log(JSON.stringify({
      windows: [
        { remaining: 20, minutes: 300 },
        { remaining: 80, minutes: 10080 }
      ]
    }));`;
    await app.request("cli.definition.file.write", {
      uploadId,
      first: true,
      data: Buffer.from(script).toString("base64"),
    });
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "usage-window-cli",
        name: "Usage window CLI",
        command: { shell: "node --version" },
        usage: { script: "usage.mjs" },
      }),
      files: [{ name: "usage.mjs", uploadId }],
    });
    await createTeam(app, {
      name: "Window minimum team",
      roles: [{ name: "Worker" }],
      makeDefault: false,
    });
    const openWorker = async () => {
      await page
        .getByRole("button", { name: "AI Agents/Teams", exact: true })
        .click();
      await page.getByRole("button", { name: "Teams", exact: true }).click();
      await page
        .getByRole("button", { name: /Window minimum team Version/ })
        .click();
      await page.getByRole("button", { name: "Worker", exact: true }).click();
    };
    await app.open(page);
    await openWorker();

    await page
      .getByRole("button", { name: "Add candidate", exact: true })
      .click();
    await page
      .getByRole("option", { name: "Usage window CLI › Default", exact: true })
      .click();

    const usageButton = page.locator('[data-iori-action="candidate-usage"]');
    const minimumInput = page.locator('[data-iori-field="candidate-minimum"]');
    const minimumWindows = page.locator(
      '[data-iori-field="candidate-minimum-window"]',
    );
    const paceMargin = page.locator(
      '[data-iori-field="candidate-pace-margin"]',
    );
    const paceWindows = page.locator(
      '[data-iori-field="candidate-pace-windows"]',
    );
    const warning = page.getByText(
      "This candidate is currently below the minimum remaining usage and will not be assigned.",
      { exact: true },
    );

    await expect(usageButton).toHaveAttribute("aria-label", "Usage: None");

    await usageButton.click();
    await expect(minimumInput).toBeVisible();
    await expect(
      minimumWindows.getByRole("radio", {
        name: "Auto (lowest remaining)",
        exact: true,
      }),
    ).toBeChecked();

    await minimumInput.fill("50");
    await expect(warning).toBeVisible();

    await minimumWindows
      .getByRole("radio", { name: "7d", exact: true })
      .check();
    await expect(warning).toHaveCount(0);

    await paceMargin.fill("10");
    await paceWindows
      .getByRole("checkbox", { name: "5h", exact: true })
      .check();
    await paceWindows
      .getByRole("checkbox", { name: "7d", exact: true })
      .check();
    await expect(usageButton).toHaveAttribute(
      "aria-label",
      "Usage: Min 50% (7d) · Consumption pace +10% (5h · 7d)",
    );

    await page.keyboard.press("Escape");
    await expect(minimumInput).toHaveCount(0);
    await expect(usageButton).toContainText(
      "Min 50% (7d) · Consumption pace +10% (5h · 7d)",
    );

    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    await expectSaveCompleted(save);

    await page.reload();
    await openWorker();
    await expect(usageButton).toHaveAttribute(
      "aria-label",
      "Usage: Min 50% (7d) · Consumption pace +10% (5h · 7d)",
    );

    await usageButton.click();
    await expect(minimumInput).toHaveValue("50");
    await expect(
      minimumWindows.getByRole("radio", { name: "7d", exact: true }),
    ).toBeChecked();
    await expect(paceMargin).toHaveValue("10");
    await expect(
      paceWindows.getByRole("checkbox", { name: "5h", exact: true }),
    ).toBeChecked();
    await expect(
      paceWindows.getByRole("checkbox", { name: "7d", exact: true }),
    ).toBeChecked();

    await minimumInput.fill("90");
    await expect(warning).toBeVisible();
  },
);

test(
  "モデル一覧の並び順・重複表示・一覧にない保存値の注意表示を確認する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const script = fileURLToPath(
      new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
    );
    const command = `'${process.execPath}' '${script}'`;
    await app.request("cli.definition.simple", {
      simple: {
        name: "ordered-cli",
        command,
        modelArgument: "--model",
        models: ["zeta", "alpha", "beta"],
      },
    });
    await app.request("cli.definition.simple", {
      simple: {
        name: "multi-provider-cli",
        command,
        modelArgument: "--model",
        models: [
          "z-provider/model-2",
          "a-provider/model-1",
          "z-provider/model-1",
        ],
      },
    });
    await app.request("cli.order.set", {
      order: ["ordered-cli", "multi-provider-cli", app.cliId],
    });
    await app.request("teams.create", {
      definition: {
        name: "Model picker team",
        description: "",
        instruction: "",
        parent: {
          id: "parent",
          cli: "ordered-cli",
          model: "unlisted-parent",
          tools: [],
          minimum: "",
        },
        roles: [
          {
            id: "worker",
            name: "Worker",
            when: "",
            limit: "",
            reuse: true,
            split: false,
            instruction: "",
            request: "",
            report: "",
            candidates: {
              high: [],
              medium: [
                {
                  id: "c1",
                  cli: "ordered-cli",
                  model: "beta",
                  tools: [],
                  minimum: "",
                },
                {
                  id: "c2",
                  cli: "ordered-cli",
                  model: "",
                  tools: [],
                  minimum: "",
                },
                {
                  id: "c3",
                  cli: "ordered-cli",
                  model: "unlisted-candidate",
                  tools: [],
                  minimum: "",
                },
                {
                  id: "c4",
                  cli: "multi-provider-cli",
                  model: "a-provider/model-1",
                  tools: [],
                  minimum: "",
                },
              ],
              low: [],
            },
          },
        ],
      },
    });

    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Teams", exact: true }).click();
    await page
      .getByRole("button", { name: /Model picker team Version/ })
      .click();

    await page
      .getByRole("button", { name: "Orchestrator", exact: true })
      .click();
    await expect(
      page.getByText("Not found in this CLI's model list", { exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Worker", exact: true }).click();
    await expect(
      page.getByText("Not found in this CLI's model list", { exact: true }),
    ).toBeVisible();

    const assertPickerLists = async () => {
      const recentGroup = page.getByRole("group", {
        name: "Models used in this team",
        exact: true,
      });
      await expect(recentGroup.getByRole("option")).toHaveText([
        "ordered-cli › Default",
        "ordered-cli › beta",
        "multi-provider-cli › a-provider/model-1",
      ]);

      const orderedCliGroup = page.getByRole("group", {
        name: "ordered-cli",
        exact: true,
      });
      await expect(orderedCliGroup.getByRole("option")).toHaveText([
        "ordered-cli › Default",
        "ordered-cli › zeta",
        "ordered-cli › alpha",
        "ordered-cli › beta",
      ]);

      const multiProviderGroup = page.getByRole("group", {
        name: "multi-provider-cli",
        exact: true,
      });
      await expect(multiProviderGroup.getByRole("option")).toHaveText([
        "multi-provider-cli › Default",
        /z-provider/,
        /a-provider/,
      ]);
      await multiProviderGroup
        .getByRole("option", { name: /z-provider/ })
        .click();
      await expect(
        multiProviderGroup.locator('[data-iori-model^="z-provider/"]'),
      ).toHaveText(["model-2", "model-1"]);
    };

    await page
      .getByRole("button", { name: "Add candidate", exact: true })
      .click();
    await assertPickerLists();

    await page.keyboard.press("Escape");
    await page
      .getByRole("combobox", {
        name: "CLI and model: ordered-cli › unlisted-candidate",
        exact: true,
      })
      .click();
    await assertPickerLists();
  },
);
