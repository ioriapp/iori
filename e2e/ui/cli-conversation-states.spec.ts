import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import {
  test,
  expect,
  openFolder,
  visibleTerminal,
  terminalId,
  sendLine,
} from "./fixtures/test.ts";
import { launch } from "./fixtures/journeys.ts";

async function expectMobileActiveOnly(
  page: Page,
  isMobile: boolean,
  count: number,
) {
  if (!isMobile) return;
  await expect(
    page.locator('[data-iori-action="sidebar-active-filter"]'),
  ).toHaveText(`Active only ${count}`);
}

async function hoverIfDesktop(row: Locator, isMobile: boolean) {
  if (!isMobile) await row.hover();
}

async function expectDesktopActiveOnlyHostOpaque(
  page: Page,
  isMobile: boolean,
) {
  if (isMobile) return;
  await page.locator('[data-iori-action="sidebar-active-filter"]').click();
  const hostButton = page.locator(".nav-host-title").first();
  await expect(hostButton).toBeDisabled();
  await expect(hostButton).toHaveCSS("opacity", "1");
  await page.locator('[data-iori-action="sidebar-active-filter"]').click();
}

test(
  "CLIの状態とAttentionが作業中から承認待ち、完了へ変わる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const cli = "state-actor";
    const script = fileURLToPath(
      new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
    );
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: cli,
        name: cli,
        command: { shell: `'${process.execPath}' '${script}'` },
        hooks: {
          format: "claude-settings",
          file: join(app.folder, "state-settings.json"),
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
    await openFolder(page, app);
    await launch(page, cli);
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, "ACTOR_READY");
    const row = page.locator(`[data-iori-terminal-row="${id}"]`);
    const attention = page.locator('[data-iori-action="attention-open"]');
    await app.input(
      id,
      JSON.stringify({ id: "work", hook: "UserPromptSubmit" }) + "\r",
    );
    await expect(
      row.getByRole("img", { name: "Running", exact: true }),
    ).toBeVisible();
    await app.input(
      id,
      JSON.stringify({
        id: "approval",
        hook: "PermissionRequest",
        payload: { tool_name: "Bash" },
      }) + "\r",
    );
    await expect(
      row.getByRole("img", { name: "Approval", exact: true }),
    ).toBeVisible();
    await expect(attention).toBeEnabled();
    await attention.click();
    const card = page
      .getByRole("region", { name: "Attention" })
      .locator(`[data-iori-attention-terminal="${id}"]`);
    await expect(card).toContainText("Bash");
    await card.getByRole("button", { name: /Approval/ }).click();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      id,
    );
    await sendLine(visibleTerminal(page), "yes");
    await app.terminalText(id, "ACTOR_PROMPT:");
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-files"]').click();
    await app.input(id, JSON.stringify({ id: "done", hook: "Stop" }) + "\r");
    await expect(
      row.getByRole("img", { name: "Unread", exact: true }),
    ).toBeVisible();
    await expect(attention).toBeDisabled();
  },
);

test(
  "失敗を表示したCLIで次の入力を送る",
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
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, "LIFECYCLE_READY:");
    await sendLine(terminal, "first request");
    await app.terminalText(id, "LIFECYCLE_FAILED:1");
    const tab = page.locator(`[data-iori-tab-cli="${cli}"]`);
    await expect(
      tab.getByRole("img", { name: "Failed", exact: true }),
    ).toBeVisible();
    await sendLine(terminal, "next request");
    await app.terminalText(id, 'LIFECYCLE_REQUEST:"next request"');
    await app.terminalText(id, "LIFECYCLE_FAILED:2");
  },
);

import type { App } from "./fixtures/test.ts";

async function registerStatusActor(app: App, cli: string, fileName: string) {
  const script = fileURLToPath(
    new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
  );
  await app.request("cli.definition.save", {
    definition: JSON.stringify({
      schema: 1,
      id: cli,
      name: cli,
      command: { shell: `'${process.execPath}' '${script}'` },
      hooks: {
        format: "claude-settings",
        file: join(app.folder, fileName),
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
}

async function backToListIfMobile(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.getByRole("button", { name: "Back to list", exact: true }).tap();
  }
}

async function sendUserMessage(page: Page, isMobile: boolean, text: string) {
  if (isMobile) {
    await page
      .getByRole("textbox", { name: "Type a message…", exact: true })
      .fill(text);
    await page.getByRole("button", { name: "Send", exact: true }).tap();
  } else {
    await sendLine(visibleTerminal(page), text);
  }
}

test(
  "スクロール範囲外の未読行に未読ピルを表示し、クリックで重ならず移動して既読で減り消える",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app, isMobile }) => {
    await page.setViewportSize(
      isMobile ? { width: 390, height: 844 } : { width: 1280, height: 720 },
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    const cli = "unread-pill-actor";
    await registerStatusActor(app, cli, "unread-pill-settings.json");
    await app.request("folders.open", { path: app.folder });
    await app.open(page);
    await page.locator('[data-iori-action="sidebar-group-recent"]').click();
    const list = page.locator('[data-iori-view="sidebar-recent-list"]');
    const rowOf = (id: string) =>
      list
        .locator(`[data-iori-terminal-row="${id}"]`)
        .locator("xpath=ancestor::div[contains(@class,'nav-status-row')]");
    const launchIdle = async (count: number) => {
      const launched: string[] = [];
      for (let index = 0; index < count; index++) {
        const { terminal } = await app.request("cli.launch", {
          cliId: cli,
          cwd: app.folder,
        });
        launched.push(terminal.id);
      }
      return launched;
    };
    const launchUnread = async (label: string) => {
      const [id] = await launchIdle(1);
      await expect(
        rowOf(id!).getByRole("img", { name: "Idle", exact: true }),
      ).toBeVisible();
      await app.input(id!, JSON.stringify({ id: label, hook: "Stop" }) + "\r");
      await expect(rowOf(id!)).toHaveAttribute("data-iori-unread", "true");
      return id!;
    };
    const bottomOldest = await launchUnread("done-0");
    await launchIdle(1);
    const bottomTarget = await launchUnread("done-2");
    await launchIdle(12);
    const topTarget = await launchUnread("done-15");
    await launchIdle(1);
    const topNewest = await launchUnread("done-17");
    await expect(list).toBeVisible();
    for (const id of [bottomOldest, bottomTarget, topTarget, topNewest]) {
      await expect(rowOf(id)).toHaveAttribute("data-iori-unread", "true");
    }

    const belowPill = page.locator('[data-iori-action="sidebar-unread-below"]');
    const abovePill = page.locator('[data-iori-action="sidebar-unread-above"]');
    await expect(belowPill).toBeVisible();
    await expect(belowPill).toContainText("2 unread");
    await expect(belowPill).toHaveAttribute("aria-label", "2 unread below");
    await expect(abovePill).toHaveCount(0);

    await belowPill.click();
    await expect(abovePill).toBeVisible();
    await expect(abovePill).toContainText("2 unread");
    await expect(abovePill).toHaveAttribute("aria-label", "2 unread above");
    await expect(belowPill).toContainText("1 unread");
    await expect(belowPill).toHaveAttribute("aria-label", "1 unread below");
    await expect(rowOf(bottomTarget)).toBeInViewport({ ratio: 1 });
    const afterBelowRow = (await rowOf(bottomTarget).boundingBox())!;
    const afterBelowBottomPill = (await belowPill.boundingBox())!;
    const afterBelowTopPill = (await abovePill.boundingBox())!;
    expect(afterBelowRow.y + afterBelowRow.height).toBeLessThanOrEqual(
      afterBelowBottomPill.y,
    );
    expect(afterBelowRow.y).toBeGreaterThanOrEqual(
      afterBelowTopPill.y + afterBelowTopPill.height,
    );

    // Reading the revealed row clears its unread state; the last bottom row stays in the pill.
    const openAndRead = async (id: string) => {
      await rowOf(id).locator("[data-iori-terminal-row]").click();
      await expect(visibleTerminal(page)).toHaveAttribute(
        "data-iori-terminal-id",
        id,
      );
      await expect(visibleTerminal(page)).toHaveAttribute(
        "data-iori-stream-state",
        "ready",
      );
      await backToListIfMobile(page, isMobile);
    };

    await openAndRead(bottomTarget);
    await expect(rowOf(bottomTarget)).not.toHaveAttribute("data-iori-unread");
    await expect(belowPill).toContainText("1 unread");

    await belowPill.click();
    await expect(belowPill).toHaveCount(0);
    await openAndRead(bottomOldest);
    await expect(rowOf(bottomOldest)).not.toHaveAttribute("data-iori-unread");
    await expect(belowPill).toHaveCount(0);

    await expect(abovePill).toContainText("2 unread");
    await abovePill.click();
    await expect(abovePill).toContainText("1 unread");
    await expect(rowOf(topTarget)).toBeInViewport({ ratio: 1 });
    const afterAboveRow = (await rowOf(topTarget).boundingBox())!;
    const afterAboveTopPill = (await abovePill.boundingBox())!;
    expect(afterAboveRow.y).toBeGreaterThanOrEqual(
      afterAboveTopPill.y + afterAboveTopPill.height,
    );

    await openAndRead(topTarget);
    await expect(rowOf(topTarget)).not.toHaveAttribute("data-iori-unread");
    await expect(abovePill).toContainText("1 unread");

    await abovePill.click();
    await expect(abovePill).toHaveCount(0);
    await openAndRead(topNewest);
    await expect(rowOf(topNewest)).not.toHaveAttribute("data-iori-unread");
    await expect(abovePill).toHaveCount(0);
    await expect(belowPill).toHaveCount(0);
  },
);

test(
  "Recent一覧で古い会話に改行送信すると先頭へ移動し、閲覧しただけでは順番が変わらない",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app, isMobile }) => {
    const cli = "recent-order-actor";
    await registerStatusActor(app, cli, "recent-order-settings.json");
    await app.request("folders.open", { path: app.folder });
    const { terminal: olderTerminal } = await app.request("cli.launch", {
      cliId: cli,
      cwd: app.folder,
    });
    const { terminal: newerTerminal } = await app.request("cli.launch", {
      cliId: cli,
      cwd: app.folder,
    });
    const older = olderTerminal.id;
    const newer = newerTerminal.id;
    await app.open(page);
    for (const id of [older, newer]) {
      await expect(
        page
          .locator(`[data-iori-terminal-row="${id}"]`)
          .getByRole("img", { name: "Idle", exact: true }),
      ).toBeVisible();
    }
    await page.locator('[data-iori-action="sidebar-group-recent"]').click();
    const list = page.locator('[data-iori-view="sidebar-recent-list"]');
    const rows = list.locator("[data-iori-terminal-row]");
    const expectOrder = async (expected: [string, string]) => {
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toHaveAttribute(
        "data-iori-terminal-row",
        expected[0],
      );
      await expect(rows.nth(1)).toHaveAttribute(
        "data-iori-terminal-row",
        expected[1],
      );
    };

    await expectOrder([newer, older]);

    // Viewing the older conversation without submitting input keeps the order unchanged.
    await list.locator(`[data-iori-terminal-row="${older}"]`).click();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      older,
    );
    await backToListIfMobile(page, isMobile);
    await expectOrder([newer, older]);

    // Submitting a line with Enter moves the older conversation to the top.
    await list.locator(`[data-iori-terminal-row="${older}"]`).click();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      older,
    );
    await sendUserMessage(page, isMobile, "move to top");
    await app.terminalText(older, "ACTOR_PROMPT:");
    await backToListIfMobile(page, isMobile);
    await expectOrder([older, newer]);

    // Viewing the other conversation without input does not move it back above.
    await list.locator(`[data-iori-terminal-row="${newer}"]`).click();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      newer,
    );
    await backToListIfMobile(page, isMobile);
    await expectOrder([older, newer]);
  },
);

test(
  "一覧をRecentに切り替えると会話を新しい順のフラット一覧で表示し、未読ドットと太字・Workspace復帰が動作する",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app, isMobile }) => {
    const cli = "status-actor";
    const script = fileURLToPath(
      new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
    );
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: cli,
        name: cli,
        command: { shell: `'${process.execPath}' '${script}'` },
        hooks: {
          format: "claude-settings",
          file: join(app.folder, "status-settings.json"),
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
    await app.request("folders.open", { path: app.folder });
    const launchTerminal = async () => {
      const { terminal } = await app.request("cli.launch", {
        cliId: cli,
        cwd: app.folder,
      });
      return terminal.id;
    };
    const needsInput = await launchTerminal();
    const failed = await launchTerminal();
    const done = await launchTerminal();
    const running = await launchTerminal();
    const idle = await launchTerminal();
    await app.open(page);
    for (const terminalId of [needsInput, failed, done, running, idle]) {
      await expect(
        page
          .locator(`[data-iori-terminal-row="${terminalId}"]`)
          .getByRole("img", { name: "Idle", exact: true }),
      ).toBeVisible();
    }
    const hook = (
      terminalId: string,
      id: string,
      event: string,
      payload = {},
    ) =>
      app.input(
        terminalId,
        JSON.stringify({ id, hook: event, payload }) + "\r",
      );
    await hook(needsInput, "approval", "PermissionRequest", {
      tool_name: "Bash",
    });
    await hook(failed, "failed", "StopFailure", {
      error: "Model unavailable",
    });
    await hook(done, "done", "Stop");
    await hook(running, "running", "UserPromptSubmit");
    await expectMobileActiveOnly(page, isMobile, 4);
    await page.locator('[data-iori-action="sidebar-group-recent"]').click();
    const list = page.locator('[data-iori-view="sidebar-recent-list"]');
    await expect(list).toBeVisible();
    await expect(list.locator("[data-iori-status-group]")).toHaveCount(0);
    await expectMobileActiveOnly(page, isMobile, 4);
    const rows = list.locator("[data-iori-terminal-row]");
    await expect(rows).toHaveCount(5);
    // app.input submits each hook line with Enter, so lastUserInputAt advances in hook order.
    const orderedIds = [running, done, failed, needsInput, idle];
    for (const [index, terminalId] of orderedIds.entries()) {
      await expect(rows.nth(index)).toHaveAttribute(
        "data-iori-terminal-row",
        terminalId,
      );
    }
    const doneRow = list
      .locator(`[data-iori-terminal-row="${done}"]`)
      .locator("xpath=ancestor::div[contains(@class,'nav-status-row')]");
    await expect(doneRow).toHaveAttribute("data-iori-unread", "true");
    await expect(
      doneRow.getByRole("img", { name: "Unread", exact: true }),
    ).toBeVisible();
    await expect(doneRow.locator(".nav-session-title")).toHaveCSS(
      "font-weight",
      "600",
    );
    await expect(
      list
        .locator(`[data-iori-terminal-row="${needsInput}"]`)
        .getByRole("img", { name: "Approval", exact: true }),
    ).toBeVisible();
    await expect(
      list
        .locator(`[data-iori-terminal-row="${failed}"]`)
        .getByRole("img", { name: "Failed", exact: true }),
    ).toBeVisible();
    await expect(
      list
        .locator(`[data-iori-terminal-row="${running}"]`)
        .getByRole("img", { name: "Running", exact: true }),
    ).toBeVisible();
    await expect(
      list
        .locator(`[data-iori-terminal-row="${idle}"]`)
        .getByRole("img", { name: "Idle", exact: true }),
    ).toBeVisible();
    const elapsedEdges = await Promise.all(
      [needsInput, failed, done, running, idle].map(async (terminalId) => {
        const time = list
          .locator(`[data-iori-terminal-row="${terminalId}"]`)
          .locator("time");
        await expect(time).toBeVisible();
        const box = (await time.boundingBox())!;
        return box.x + box.width;
      }),
    );
    expect(
      Math.max(...elapsedEdges) - Math.min(...elapsedEdges),
    ).toBeLessThanOrEqual(1);
    await hoverIfDesktop(doneRow, isMobile);
    const menuButton = doneRow.locator('[data-iori-action="terminal-menu"]');
    await expect(menuButton).toBeVisible();
    await menuButton.click();
    await expect(
      page.locator('[data-iori-action="terminal-close"]'),
    ).toBeVisible();
    await page.locator('[data-iori-action="terminal-close"]').click();
    const confirm = page.getByRole("dialog", { name: /is running/ });
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Close terminal" }).click();
    await expect(
      list.locator(`[data-iori-terminal-row="${done}"]`),
    ).toHaveCount(0);
    await expectMobileActiveOnly(page, isMobile, 3);
    await page.locator('[data-iori-action="sidebar-group-workspace"]').click();
    await expect(list).toBeHidden();
    await expect(
      page.locator(`[data-iori-worktree-path=${JSON.stringify(app.folder)}]`),
    ).toBeVisible();
    await expectDesktopActiveOnlyHostOpaque(page, isMobile);
  },
);
