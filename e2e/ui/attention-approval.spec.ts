import { createTeam, launch, openPath } from "./fixtures/journeys.ts";
import type { Page } from "@playwright/test";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type App,
  test,
  expect,
  openFolder,
  visibleTerminal,
  terminalId,
  sendLine,
} from "./fixtures/test.ts";

test(
  "子の承認待ちをPCのAttentionポップオーバーから開いて回答する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const childCli = "approval-actor";
    const script = fileURLToPath(
      new URL("../../verification/host/lifecycle-cli.mjs", import.meta.url),
    );
    const savedCli = await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: childCli,
        name: childCli,
        command: {
          shell: `'${process.execPath}' '${script}' --action approval`,
        },
        hooks: {
          format: "claude-settings",
          file: join(app.folder, "approval-settings.json"),
          sessionId: "session_id",
          rules: [
            { event: "SessionStart", state: "idle" },
            { event: "UserPromptSubmit", state: "active" },
            {
              event: "PermissionRequest",
              state: "waiting",
              attention: "approval",
              tool: "tool_name",
            },
            { event: "Stop", state: "done" },
          ],
        },
      }),
    });
    expect(savedCli).toHaveProperty("cliId", childCli);
    await createTeam(app, {
      name: "Approval team",
      roles: [{ name: "Worker", candidate: { cli: childCli } }],
    });
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Approval team", exact: true })
      .click();
    const parent = await terminalId(visibleTerminal(page));
    await app.terminalText(parent, "ACTOR_PROMPT:");
    await sendLine(
      visibleTerminal(page),
      JSON.stringify({
        id: "delegate",
        command: [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "Approval task",
          "--worktree",
          "parent",
          "--body",
          "Request approval.",
        ],
      }),
    );
    const row = page
      .locator("[data-iori-child-id]")
      .filter({ hasText: "Approval task" });
    await expect(row).toBeVisible();
    const attention = page.locator('[data-iori-action="attention-open"]');
    await expect(attention).toBeEnabled();
    await attention.click();
    const { terminals } = await app.request("terminal.list", {});
    const child = terminals.find((entry) => entry.teamChild)!.id;
    expect(child).not.toBe(parent);
    const card = page
      .getByRole("region", { name: "Attention" })
      .locator(`[data-iori-attention-terminal="${child}"]`);
    await expect(card).toContainText("Approval task");
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      parent,
    );
    await card.getByRole("button", { name: /Approval task/ }).click();
    const terminal = visibleTerminal(page);
    await expect(terminal).toHaveAttribute("data-iori-terminal-id", child);
    await app.terminalText(child, "LIFECYCLE_APPROVAL");
    await sendLine(terminal, "yes");
    await app.terminalText(child, 'LIFECYCLE_REQUEST:"yes"');
    await app.terminalText(child, "LIFECYCLE_DONE:");
    await expect(attention).toBeDisabled();
  },
);

test(
  "別のHostの承認待ちをAttentionから開いて回答する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const host = await app.addHost();
    await app.registerHost(host);
    const cli = "remote-approval";
    const script = fileURLToPath(
      new URL("../../verification/host/lifecycle-cli.mjs", import.meta.url),
    );
    await host.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: cli,
        name: cli,
        command: {
          shell: `'${process.execPath}' '${script}' --action approval`,
        },
        hooks: {
          format: "claude-settings",
          file: join(host.folder, "approval-settings.json"),
          sessionId: "session_id",
          rules: [
            { event: "SessionStart", state: "idle" },
            { event: "UserPromptSubmit", state: "active" },
            {
              event: "PermissionRequest",
              state: "waiting",
              attention: "approval",
              tool: "tool_name",
            },
            { event: "Stop", state: "done" },
          ],
        },
      }),
    });
    await app.open(page);
    await openPath(page, host.folder, host.hostKey);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: cli, exact: true })
      .click();
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, "LIFECYCLE_READY:");
    await sendLine(terminal, "request");
    await app.terminalText(id, "LIFECYCLE_APPROVAL");
    await openPath(page, app.folder, app.hostKey);
    const attention = page.locator('[data-iori-action="attention-open"]');
    await expect(attention).toBeEnabled();
    await attention.click();
    const card = page
      .getByRole("region", { name: "Attention" })
      .locator(`[data-iori-attention-terminal="${id}"]`);
    await expect(card).toContainText(cli);
    await card.getByRole("button", { name: new RegExp(cli) }).click();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      id,
    );
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-host-key",
      host.hostKey,
    );
    await sendLine(visibleTerminal(page), "yes");
    await app.terminalText(id, 'LIFECYCLE_REQUEST:"yes"');
    await app.terminalText(id, "LIFECYCLE_DONE:");
    await expect(attention).toBeDisabled();
  },
);

async function registerApprovalCli(app: App) {
  const script = fileURLToPath(
    new URL("../host/fixtures/approval-cli.mjs", import.meta.url),
  );
  await app.request("cli.definition.save", {
    definition: JSON.stringify({
      schema: 1,
      id: "claude",
      name: "claude",
      command: { shell: `'${process.execPath}' '${script}' claude` },
    }),
  });
}

async function showApprovals(
  page: Page,
  app: App,
  names: string[],
  options: { postToolUse?: boolean } = {},
) {
  await registerApprovalCli(app);
  await app.open(page);
  await openFolder(page, app, true);
  const requests: { id: string; name: string }[] = [];
  for (const name of names) {
    await launch(page, "claude");
    const previous = requests.at(-1);
    if (previous)
      await expect(visibleTerminal(page)).not.toHaveAttribute(
        "data-iori-terminal-id",
        previous.id,
      );
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "APPROVAL_READY");
    requests.push({ id, name });
  }
  await page.getByRole("button", { name: "Back to list" }).tap();
  const cards = page
    .getByRole("region", { name: "Attention" })
    .getByRole("article");
  const card = (name: string) => cards.filter({ hasText: `echo ${name}` });
  const allow = (name: string) =>
    card(name).getByRole("button", { name: "Allow", exact: true });
  for (const { id, name } of requests) {
    await app.input(
      id,
      JSON.stringify({ id: name, command: `echo ${name}`, ...options }) + "\r",
    );
    await expect(allow(name)).toBeEnabled();
  }
  return { cards, card, allow, requests };
}

// The fixture's Host API client is registered separately from the phone.
async function allowElsewhere(app: App, terminalId: string) {
  const { terminals } = await app.request("terminal.list", {});
  const approval = terminals.find((entry) => entry.id === terminalId)?.cliStatus
    ?.attention?.approval;
  await app.request("terminal.approval.respond", {
    terminalId,
    approvalId: approval!.id,
    decision: "allow",
  });
}

test(
  "PCのAttentionポップオーバーから承認を直接許可・拒否できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await registerApprovalCli(app);
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "claude");
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, "APPROVAL_READY");
    const attention = page.locator('[data-iori-action="attention-open"]');
    const card = () =>
      page
        .getByRole("region", { name: "Attention" })
        .locator(`[data-iori-attention-terminal="${id}"]`);
    await app.input(
      id,
      JSON.stringify({ id: "allow", command: "echo allow-me" }) + "\r",
    );
    await expect(attention).toContainText("1");
    await attention.click();
    await expect(card()).toContainText("echo allow-me");
    await expect(
      card().getByRole("button", { name: "Deny", exact: true }),
    ).toBeEnabled();
    await card().getByRole("button", { name: "Allow", exact: true }).click();
    await expect(card().getByRole("status")).toHaveText("Allowed");
    await expect(attention).toBeDisabled();
    await app.input(
      id,
      JSON.stringify({ id: "deny", command: "echo deny-me" }) + "\r",
    );
    await expect(attention).toContainText("1");
    await attention.click();
    await expect(card()).toContainText("echo deny-me");
    await card().getByRole("button", { name: "Deny", exact: true }).click();
    await expect(card().getByRole("status")).toHaveText("Denied");
    await expect(attention).toBeDisabled();
  },
);

test(
  "PCで単独CLIの未確認失敗をAttentionから開くと消え、一覧の失敗表示は残る",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const cli = "failure-actor";
    const script = fileURLToPath(
      new URL("../../verification/host/lifecycle-cli.mjs", import.meta.url),
    );
    const saved = await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: cli,
        name: cli,
        command: {
          shell: `'${process.execPath}' '${script}' --action failure`,
        },
        hooks: {
          format: "claude-settings",
          file: join(app.folder, "failure-settings.json"),
          sessionId: "session_id",
          rules: [
            { event: "SessionStart", state: "idle" },
            { event: "UserPromptSubmit", state: "active" },
            {
              event: "StopFailure",
              state: "done",
              outcome: "failure",
              failure: ["error"],
            },
          ],
        },
      }),
    });
    expect(saved).toHaveProperty("cliId", cli);
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: cli, exact: true })
      .click();
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "LIFECYCLE_READY:");
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-files"]').click();
    await app.input(id, "first request\r");
    const attention = page.locator('[data-iori-action="attention-open"]');
    const row = page.locator(`[data-iori-terminal-row="${id}"]`);
    await expect(attention).toBeEnabled();
    await expect(attention).toContainText("1");
    await expect(
      row.getByRole("img", { name: "Failed", exact: true }),
    ).toBeVisible();
    await attention.click();
    const card = page
      .getByRole("region", { name: "Attention" })
      .locator(`[data-iori-attention-terminal="${id}"]`);
    await expect(card).toContainText("Failed");
    await expect(card).toContainText("Model unavailable");
    await card.getByRole("button", { name: /Failed/ }).click();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      id,
    );
    await expect(attention).toBeDisabled();
    await expect(
      row.getByRole("img", { name: "Failed", exact: true }),
    ).toBeVisible();
  },
);

test(
  "別のデバイスと回答が重なってもスマホに案内と同じTerminalの次の承認待ちが表示される",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const { cards, allow, requests } = await showApprovals(
      page,
      app,
      ["first"],
      {
        postToolUse: false,
      },
    );
    const { id } = requests[0];
    await app.faults.hold("terminal.approval.respond");
    await allow("first").tap();
    await expect(allow("first")).toHaveAttribute("aria-busy", "true");
    await allowElsewhere(app, id);
    await app.input(
      id,
      JSON.stringify({
        id: "next",
        tool: "WebFetch",
        toolInput: { url: "https://example.com" },
      }) + "\r",
    );
    const next = cards.filter({ hasText: "WebFetch" });
    await expect(next).toBeVisible();
    await app.faults.clear();
    await expect(cards.getByRole("status")).toHaveText(
      "Open the CLI screen to check the approval status.",
    );
    await expect(next.getByRole("button", { name: "Allow" })).toHaveCount(0);
    await next.getByRole("button", { name: /WebFetch/ }).tap();
    await expect(visibleTerminal(page)).toBeVisible();
  },
);

test(
  "別のデバイスで先頭の承認に回答した直後にスマホで同じ位置をタップしても次の承認待ちが残る",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.clock.install();
    const { card, allow, requests } = await showApprovals(page, app, [
      "first",
      "second",
    ]);
    const bounds = (await allow("first").boundingBox())!;
    const deny = card("second").getByRole("button", {
      name: "Deny",
      exact: true,
    });
    await allowElsewhere(app, requests[0].id);
    await expect(allow("second")).toBeDisabled();
    await expect(deny).toBeDisabled();
    await page.touchscreen.tap(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
    );
    await page.clock.fastForward(1000);
    await expect(allow("second")).toBeEnabled();
    await deny.tap();
    await expect(card("second").getByRole("status")).toHaveText("Denied");
  },
);

test(
  "スマホで許可を同じ位置で連続タップしても次の承認待ちが残る",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { cards, card, allow } = await showApprovals(page, app, [
      "first",
      "second",
    ]);
    const button = allow("first");
    const bounds = (await button.boundingBox())!;
    await button.tap();
    // The second tap lands at the first button's coordinates after the Host replies.
    await expect(button).toBeHidden();
    await page.touchscreen.tap(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
    );
    await expect(card("first").getByRole("status")).toHaveText("Allowed");
    await expect(allow("second")).toBeEnabled();
    const attention = page.getByRole("region", { name: "Attention" });
    await expect(attention.getByText("1", { exact: true })).toBeVisible();
    await cards.getByRole("button", { name: "Deny", exact: true }).tap();
    await expect(card("second").getByRole("status")).toHaveText("Denied");
    await expect(cards).toHaveCount(0);
    await expect(attention).toHaveCount(0);
  },
);

test(
  "スマホで3件の承認待ちを順に許可してもカードが重複せず、次の許可ボタンが移動しない",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await page.clock.install();
    const { cards, card, allow } = await showApprovals(page, app, [
      "first",
      "second",
      "third",
    ]);
    const second = (await allow("second").boundingBox())!;
    const third = (await allow("third").boundingBox())!;
    await allow("first").tap();
    await expect(card("first").getByRole("status")).toHaveText("Allowed");
    expect(await allow("second").boundingBox()).toEqual(second);
    await expect(cards).toHaveCount(3);

    // Advance past the old dismissal timer before tapping the original position.
    await page.clock.fastForward(2000);
    expect(await allow("second").boundingBox()).toEqual(second);
    expect(await allow("third").boundingBox()).toEqual(third);
    await page.touchscreen.tap(
      second.x + second.width / 2,
      second.y + second.height / 2,
    );
    await expect(card("second").getByRole("status")).toHaveText("Allowed");
    await expect(allow("third")).toBeEnabled();
    expect(await allow("third").boundingBox()).toEqual(third);
    await expect(cards).toHaveCount(3);
    await page.setViewportSize({ width: 320, height: 350 });
    const jump = page.getByRole("button", { name: "Attention 1", exact: true });
    await page
      .getByRole("button", { name: "Add iori Host", exact: true })
      .scrollIntoViewIfNeeded();
    await expect(jump).toBeInViewport({ ratio: 1 });
    await jump.tap();
    await expect(
      page.getByRole("heading", { name: "Attention" }),
    ).toBeInViewport();
    await expect(jump).toBeHidden();
    await card("third")
      .getByRole("button", { name: /Approval/ })
      .tap();
    const back = page.getByRole("button", {
      name: "Back to list",
      exact: true,
    });
    await expect(back).toHaveText("1");
    await back.tap();
    await expect(cards).toHaveCount(1);
    await expect(card("third")).toBeInViewport();
  },
);

test(
  "スマホで最後のフォルダーを一覧から削除しても承認できる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await registerApprovalCli(app);
    await app.open(page);
    await openFolder(page, app, true);
    await launch(page, "claude");
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "APPROVAL_READY");
    await page.getByRole("button", { name: "Back to list" }).tap();
    await app.request("folders.sidebar.remove", { path: app.folder });
    await expect(
      page.getByRole("button", { name: "Add folder…" }),
    ).toBeVisible();
    await app.input(
      id,
      JSON.stringify({ id: "approval", command: "echo approval" }) + "\r",
    );
    const card = page.getByRole("article").filter({ hasText: "echo approval" });
    await expect(
      card.getByRole("button", { name: "Allow", exact: true }),
    ).toBeEnabled();
    await card.getByRole("button", { name: "Allow", exact: true }).tap();
    await expect(card.getByRole("status")).toHaveText("Allowed");
  },
);

test(
  "スマホで切断中も直前の承認待ちと会話を表示し、再接続後に回答できる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await registerApprovalCli(app);
    await app.open(page);
    await openFolder(page, app, true);
    await launch(page, app.cliId);
    await app.terminalText(
      await terminalId(visibleTerminal(page)),
      "ACTOR_READY",
    );
    await launch(page, "claude");
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "APPROVAL_READY");
    await app.input(
      id,
      JSON.stringify({ id: "offline", command: "echo offline" }) + "\r",
    );
    await page.getByRole("button", { name: "Back to list" }).tap();
    const recent = page.locator(`[data-iori-row-cli="${app.cliId}"]`);
    const card = page.getByRole("article").filter({ hasText: "echo offline" });
    const allow = card.getByRole("button", { name: "Allow", exact: true });
    const deny = card.getByRole("button", { name: "Deny", exact: true });
    await expect(allow).toBeEnabled();
    await expect(recent).toBeVisible();
    await app.setOffline(true);
    await expect(card).toContainText("Disconnected");
    await expect(allow).toBeDisabled();
    await expect(deny).toBeDisabled();
    await expect(recent).toBeVisible();
    await expect(
      page.getByRole("img", { name: "Disconnected", exact: true }),
    ).toBeVisible();
    const create = page.getByRole("button", { name: "New tab", exact: true });
    const add = page.getByRole("button", { name: "Add folder", exact: true });
    await expect(create).toBeDisabled();
    await expect(add).toBeDisabled();
    await app.setOffline(false);
    await expect(deny).toBeEnabled();
    await expect(add).toBeEnabled();
    await expect(create).toBeEnabled();
    await deny.tap();
    await expect(card.getByRole("status")).toHaveText("Denied");
  },
);

test(
  "PCのAttentionポップオーバーは切断中も直前の承認待ちを保持して回答を無効にする",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await registerApprovalCli(app);
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "claude");
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "APPROVAL_READY");
    await app.input(
      id,
      JSON.stringify({ id: "offline-pc", command: "echo offline-pc" }) + "\r",
    );
    const attention = page.locator('[data-iori-action="attention-open"]');
    await expect(attention).toContainText("1");
    await attention.click();
    const card = page
      .getByRole("region", { name: "Attention" })
      .locator(`[data-iori-attention-terminal="${id}"]`);
    const allow = card.getByRole("button", { name: "Allow", exact: true });
    const deny = card.getByRole("button", { name: "Deny", exact: true });
    await expect(card).toContainText("echo offline-pc");
    await expect(allow).toBeEnabled();
    await expect(deny).toBeEnabled();
    await app.setOffline(true);
    await expect(card).toContainText("Disconnected");
    await expect(allow).toBeDisabled();
    await expect(deny).toBeDisabled();
    await app.setOffline(false);
    await expect(allow).toBeEnabled();
    await expect(deny).toBeEnabled();
    await deny.click();
    await expect(card.getByRole("status")).toHaveText("Denied");
  },
);

test(
  "スマホの承認行から送信の失敗を再試行して回答する",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    // AC-06: the mobile approval action reaches the Host without opening the CLI.
    await registerApprovalCli(app);
    await app.open(page);
    await openFolder(page, app, true);
    await page.getByRole("button", { name: "New tab", exact: true }).tap();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "claude", exact: true })
      .tap();
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "APPROVAL_READY");
    await app.input(
      id,
      JSON.stringify({ id: "inline", command: "echo approval" }) + "\r",
    );
    const back = page.getByRole("button", {
      name: "Back to list",
      exact: true,
    });
    await expect(back).toHaveText("1");
    await back.tap();
    await page
      .getByRole("textbox", { name: "Search", exact: true })
      .fill("missing folder");
    await page.getByRole("button", { name: /^Active only/ }).tap();
    const list = page.locator('[data-iori-view="mobile-list"]');
    const row = list.locator(`[data-iori-attention-terminal="${id}"]`);
    const allow = row.getByRole("button", { name: "Allow", exact: true });
    const deny = row.getByRole("button", { name: "Deny", exact: true });
    await expect(allow).toBeVisible();
    await expect(row).toContainText(app.hostName);
    await expect(row).toContainText(basename(app.folder));
    await app.faults.fail("terminal.approval.respond");
    await allow.tap();
    await expect(row.getByRole("alert")).toHaveText(
      "Could not send. Check the connection and try again.",
    );
    await row.getByRole("alert").tap();
    await expect(allow).toBeEnabled();
    await expect(deny).toBeEnabled();
    await app.faults.hold("terminal.approval.respond");
    await allow.tap();
    await expect(allow).toHaveAttribute("aria-busy", "true");
    await expect(deny).toBeDisabled();
    await expect(row.getByRole("alert")).toHaveCount(0);
    await app.faults.clear();
    await expect(row).toHaveCount(0);
    await expect(list).toBeVisible();
  },
);
