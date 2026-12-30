import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { limitKey } from "../../packages/protocol/src/index.ts";
import { centeredDialogFrame } from "./fixtures/browser.ts";
import { createTeam } from "./fixtures/journeys.ts";
import { expect, test, type App } from "./fixtures/test.ts";

test.beforeEach(async ({ registeredApp: app }) => {
  const script = fileURLToPath(
    new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
  );
  await app.request("cli.definition.save", {
    cliId: app.cliId,
    definition: JSON.stringify({
      schema: 1,
      id: app.cliId,
      name: "Studio CLI",
      command: { shell: `'${process.execPath}' '${script}'` },
      models: { candidates: ["atlas", "nova"] },
      launch: {
        model: ["--model", "{model}"],
        permissions: { plan: ["--plan"], edit: ["--edit"] },
      },
    }),
  });
});

async function workerTeam(
  app: App,
  name: string,
  cli = app.cliId,
  model = "atlas",
) {
  const { id } = await createTeam(app, {
    name,
    cli,
    roles: [{ name: "Worker", candidate: { model } }],
    makeDefault: false,
  });
  return (await app.request("teams.read", { teamId: id })).saved;
}

async function openTeams(page: Page, app: App) {
  await app.open(page);
  await page
    .getByRole("button", { name: "AI Agents/Teams", exact: true })
    .click();
  await page.getByRole("button", { name: "Teams", exact: true }).click();
  return page.getByRole("dialog", { name: "Replace model", exact: true });
}

async function chooseTarget(page: Page) {
  await page.getByRole("combobox", { name: "To", exact: true }).click();
  await page
    .getByRole("option", { name: "Studio CLI › nova", exact: true })
    .click();
}

async function openSources(page: Page, app: App) {
  const dialog = await openTeams(page, app);
  await page.getByRole("button", { name: "Replace model" }).click();
  await dialog.getByRole("combobox", { name: "From" }).click();
  return dialog;
}

test(
  "全チームの置換で非表示のチームを除き、重複を削除して履歴・自動化・同時実行の上限に反映する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const team = await workerTeam(app, "Development");
    const candidates = team.roles[0].candidates.medium;
    candidates.push({ ...candidates[0], id: "second", model: "nova" });
    await app.request("teams.save", {
      teamId: team.id,
      baseVersion: team.version,
      definition: team,
    });
    const hidden = await workerTeam(app, "Archive");
    await app.request("teams.hidden.set", { teamId: hidden.id, hidden: true });
    const sourceLimit = limitKey(app.cliId, "model", "atlas");
    await app.request("teams.settings", {
      defaultTeam: "",
      limits: { [sourceLimit]: "2" },
    });
    await app.request("automation.save", {
      definition: {
        name: "Daily review",
        instruction: "Review the changes.",
        cwd: app.folder,
        target: { kind: "cli", candidate: candidates[0] },
        schedule: { kind: "manual" },
        missed: "skip",
        enabled: false,
      },
    });

    const dialog = await openSources(page, app);
    const source = page.getByRole("option", { name: "Studio CLI › atlas" });
    await expect(source).toContainText(/1 team · 1 place\b/);
    await source.click();
    await chooseTarget(page);
    const checkbox = (name: string) =>
      dialog.getByRole("checkbox", { name, exact: true });
    const heading = (name: string) =>
      dialog.getByRole("heading", { name, exact: true });
    await expect(checkbox("Development")).toBeChecked();
    await expect(dialog.getByText("Removed as duplicate")).toBeVisible();
    await expect(heading("Hidden teams")).toBeVisible();
    await expect(checkbox("Archive")).toBeChecked({ checked: false });
    await expect(heading("Automations")).toBeVisible();
    await expect(checkbox("Daily review")).toBeChecked();
    await expect(heading("Concurrency limit")).toBeVisible();
    await expect(checkbox("Set nova limit to 2")).toBeChecked();
    await dialog
      .getByRole("button", { name: "Replace 2, copy limit and save" })
      .click();

    await page.getByRole("button", { name: /Development Version/ }).click();
    await page.getByRole("button", { name: "History", exact: true }).click();
    await expect(
      page
        .getByRole("dialog", { name: "Team history" })
        .getByRole("button")
        .getByText(
          "Replaced model: Studio CLI › atlas → Studio CLI › nova (1)",
          { exact: true },
        ),
    ).toBeVisible();
    const { teams, limits } = await app.request("teams.list", {});
    const changed = teams.find(({ saved }) => saved.id === team.id)?.saved;
    expect(changed?.roles[0].candidates.medium).toMatchObject([
      { cli: app.cliId, model: "nova" },
    ]);
    expect(teams.find(({ saved }) => saved.id === hidden.id)).toMatchObject({
      hidden: true,
      saved: hidden,
    });
    expect(limits).toMatchObject({
      [sourceLimit]: "2",
      [limitKey(app.cliId, "model", "nova")]: "2",
    });
    const { automations } = await app.request("automation.list", {});
    expect(automations[0].target).toMatchObject({
      kind: "cli",
      candidate: { cli: app.cliId, model: "nova" },
    });
  },
);

test(
  "別のCLIへの置換で、置換元の許可ごとに異なる許可を選んで保存する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const team = await workerTeam(app, "Development", "codex", "gpt-5");
    const teamId = team.id;
    const worker = team.roles[0].candidates.medium[0];
    worker.permission = "on-request";
    worker.sandbox = "workspace-write";
    team.parent = { ...worker, id: "parent", sandbox: "read-only" };
    await app.request("teams.save", {
      teamId,
      baseVersion: team.version,
      definition: team,
    });

    const dialog = await openSources(page, app);
    await page.getByRole("option", { name: "Codex › gpt-5" }).click();
    await chooseTarget(page);
    await expect(
      dialog.getByRole("heading", { name: "Permission mapping" }),
    ).toBeVisible();
    const unmapped = dialog.getByRole("button", {
      name: "Permissions: Not specified",
    });
    await expect(unmapped).toHaveCount(2);
    await expect(
      dialog.getByText("on-request · read-only", { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText("on-request · workspace-write", { exact: true }),
    ).toBeVisible();
    for (const permission of ["plan", "edit"]) {
      await unmapped.first().click();
      await page
        .getByRole("combobox", { name: "Permissions", exact: true })
        .click();
      await page.getByRole("option", { name: permission, exact: true }).click();
      await dialog
        .getByRole("button", { name: `Permissions: ${permission}` })
        .click();
    }
    await dialog.getByRole("button", { name: "Replace 2 and save" }).click();
    await expect(dialog).toBeHidden();
    const { saved } = await app.request("teams.read", { teamId });
    const target = { cli: app.cliId, model: "nova" };
    expect(saved.parent).toMatchObject({ ...target, permission: "plan" });
    expect(saved.roles[0].candidates.medium[0]).toMatchObject({
      ...target,
      permission: "edit",
    });
  },
);

test(
  "候補からこのチームのみの置換を下書きに反映し、確認して破棄する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await workerTeam(app, "Development");
    const dialog = await openTeams(page, app);
    await page.getByRole("button", { name: /Development Version/ }).click();
    await page.getByRole("button", { name: "Worker", exact: true }).click();
    await page.getByRole("button", { name: "Candidate actions" }).click();
    await page.getByRole("menuitem", { name: "Replace model" }).click();
    await expect(dialog.getByRole("combobox", { name: "From" })).toHaveText(
      "Studio CLI › atlas",
    );
    await expect(
      dialog.getByRole("radio", { name: "This team only" }),
    ).toBeChecked();
    await chooseTarget(page);
    await dialog
      .getByRole("button", { name: "Replace 1 (apply to draft)" })
      .click();
    const save = page.getByRole("button", { name: "Save", exact: true });
    const undo = page.getByRole("button", {
      name: "Discard changes",
      exact: true,
    });
    const model = page.getByRole("combobox", { name: /^CLI and model:/ });
    await expect(save).toBeEnabled();
    await expect(undo).toBeEnabled();
    await expect(model).toHaveText("Studio CLI › nova");
    await expect(
      page.getByText("Replaced 1 place in the draft.", { exact: true }),
    ).toBeVisible();
    await undo.click();
    const discard = page.getByRole("dialog", { name: "Discard changes?" });
    await discard.getByRole("button", { name: "Cancel" }).click();
    await expect(model).toHaveText("Studio CLI › nova");
    await undo.click();
    await discard.getByRole("button", { name: "Discard changes" }).click();
    await expect(model).toHaveText("Studio CLI › atlas");
    await expect(save).toBeDisabled();
  },
);

test(
  "未保存の説明を残してすべてのTeamのモデルを置換し、その後の保存で説明も反映する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const team = await workerTeam(app, "Development");
    const read = () => app.request("teams.read", { teamId: team.id });
    const dialog = await openTeams(page, app);
    await page.getByRole("button", { name: /Development Version/ }).click();
    const description = page.getByRole("textbox", { name: "Description" });
    await description.fill("Review changes before merging.");
    await page.getByRole("button", { name: "Worker", exact: true }).click();
    await page.getByRole("button", { name: "Candidate actions" }).click();
    await page.getByRole("menuitem", { name: "Replace model" }).click();
    await dialog.getByRole("radio", { name: "All teams" }).click();
    await chooseTarget(page);
    await expect(
      dialog.getByRole("checkbox", { name: "Development" }),
    ).toBeChecked();
    await dialog.getByRole("button", { name: "Replace 1 and save" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("combobox", { name: /^CLI and model:/ }),
    ).toHaveText("Studio CLI › nova");
    const { saved } = await read();
    expect(saved.roles[0].candidates.medium[0].model).toBe("nova");
    expect(saved.description).toBe(team.description);

    await page
      .getByRole("button", { name: "Team overview", exact: true })
      .click();
    await expect(description).toHaveValue("Review changes before merging.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Team saved", { exact: true })).toBeVisible();
    const afterSave = (await read()).saved;
    expect(afterSave.description).toBe("Review changes before merging.");
    expect(afterSave.roles[0].candidates.medium[0].model).toBe("nova");
  },
);

test(
  "すべてのTeamで下書きにだけ追加した候補を置換しても保存済みの定義は変わらない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const team = await workerTeam(app, "Development", app.cliId, "");
    const dialog = await openTeams(page, app);
    await page.getByRole("button", { name: /Development Version/ }).click();
    await page.getByRole("button", { name: "Worker", exact: true }).click();
    await page
      .getByRole("button", { name: "Add candidate", exact: true })
      .click();
    await page
      .getByRole("option", { name: "Studio CLI › atlas", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Candidate actions" })
      .last()
      .click();
    await page.getByRole("menuitem", { name: "Replace model" }).click();
    await dialog.getByRole("radio", { name: "All teams" }).click();
    await chooseTarget(page);
    const apply = dialog.getByRole("button", {
      name: "Replace 1 (apply to draft)",
    });
    await expect(apply).toBeEnabled();
    await apply.click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText("Replaced 1 place in the draft.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "CLI and model: Studio CLI › nova" }),
    ).toBeVisible();
    expect(
      (await app.request("teams.read", { teamId: team.id })).saved,
    ).toEqual(team);
  },
);

test(
  "Automationsを読み込み中でもTeamのモデルを置換して保存できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const team = await workerTeam(app, "Development");
    await app.faults.hold("automation.list");
    const dialog = await openSources(page, app);
    await page.getByRole("option", { name: "Studio CLI › atlas" }).click();
    await chooseTarget(page);
    await expect(dialog.getByText("Loading Automations")).toBeVisible();
    const save = dialog.getByRole("button", { name: "Replace 1 and save" });
    await expect(save).toBeEnabled();
    await save.click();
    await expect(dialog).toBeHidden();
    await app.faults.clear();
    const { saved } = await app.request("teams.read", { teamId: team.id });
    expect(saved.roles[0].candidates.medium[0].model).toBe("nova");
  },
);

test(
  "長いプレビューでも置換の競合と再読み込みの失敗をボタンと一緒に確認できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const team = await workerTeam(app, "Development");
    for (const name of ["Review", "Support"]) {
      await createTeam(app, {
        name,
        roles: Array.from({ length: 12 }, (_, index) => ({
          id: `worker-${index}`,
          name: `Worker ${index + 1}`,
          candidate: { id: `candidate-${index}`, model: "atlas" },
        })),
        makeDefault: false,
      });
    }
    await app.faults.hold("automation.list");
    const dialog = await openSources(page, app);
    await page.getByRole("option", { name: "Studio CLI › atlas" }).click();
    const frame = await centeredDialogFrame(dialog);
    await chooseTarget(page);
    const loading = dialog.getByText("Loading Automations");
    await expect(loading).toBeVisible();
    expect(await dialog.boundingBox()).toEqual(frame);
    await app.faults.clear();
    await expect(loading).toBeHidden();
    expect(await dialog.boundingBox()).toEqual(frame);
    await app.request("teams.save", {
      teamId: team.id,
      baseVersion: team.version,
      definition: { ...team, name: "New name" },
    });
    await dialog.getByRole("button", { name: /Replace \d+ and save/ }).click();
    const alert = dialog.getByRole("alert");
    const reload = alert.getByRole("button", { name: "Reload" });
    await expect(alert).toContainText("changed or were deleted.");
    await expect(alert.getByText(/Development/)).toBeInViewport({ ratio: 1 });
    await expect(reload).toBeInViewport({ ratio: 1 });
    await app.faults.fail("teams.list");
    await reload.click();
    await expect(
      alert.getByText("Could not replace models. Try again."),
    ).toBeInViewport({ ratio: 1 });
    await expect(reload).toBeInViewport({ ratio: 1 });
    await app.faults.clear();
    await reload.click();
    await expect(
      dialog.getByRole("checkbox", { name: "New name" }),
    ).toBeChecked();
  },
);

test(
  "別のデバイスでの変更を上書きせず、再読み込み後に最新のチームで置換する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const team = await workerTeam(app, "Development");
    const dialog = await openSources(page, app);
    await page.getByRole("option", { name: "Studio CLI › atlas" }).click();
    await chooseTarget(page);
    await expect(
      dialog.getByRole("checkbox", { name: "Development" }),
    ).toBeChecked();
    const teamId = team.id;
    const updated = await app.request("teams.save", {
      teamId,
      baseVersion: team.version,
      definition: { ...team, name: "New name" },
    });
    const save = dialog.getByRole("button", { name: "Replace 1 and save" });
    await save.click();
    await expect(dialog.getByRole("alert")).toContainText(
      "changed or were deleted.",
    );
    expect(await app.request("teams.read", { teamId })).toEqual(updated);
    await dialog.getByRole("button", { name: "Reload" }).click();
    await expect(
      dialog.getByRole("checkbox", { name: "New name" }),
    ).toBeChecked();
    await save.click();
    await expect(
      page.getByText("Replaced 1 place and saved.", { exact: true }),
    ).toBeVisible();
    const { saved } = await app.request("teams.read", { teamId });
    expect(saved.name).toBe("New name");
    expect(saved.roles[0].candidates.medium[0].model).toBe("nova");
  },
);
