import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { createTeam, launch } from "./fixtures/journeys.ts";
import { prepareReview, taskHistory } from "./fixtures/task-history.ts";
import {
  type App,
  expect,
  openFolder,
  terminalId,
  test,
  visibleTerminal,
} from "./fixtures/test.ts";
import { repository } from "./support/reading.ts";

async function actorCommand(
  app: App,
  terminalId: string,
  id: string,
  command: string[],
) {
  await app.input(terminalId, JSON.stringify({ id, command }) + "\r");
  const output = await app.terminalText(
    terminalId,
    new RegExp(`ACTOR_RESULT:${id}:.*\\r?\\n`),
  );
  const line = output.match(new RegExp(`ACTOR_RESULT:${id}:([^\\r\\n]+)`))?.[1];
  expect(line).toBeDefined();
  const result = JSON.parse(line!) as {
    ok: boolean;
    data?: { task?: string; child?: string };
  };
  expect(result.ok).toBe(true);
  return result;
}

const LONG_MODEL =
  "openrouter/some-research-organization/extremely-long-model-name-instruct-256k-preview-20261120";

async function captureTaskHistoryScreenshots(
  page: Parameters<typeof taskHistory>[0],
  history: ReturnType<typeof taskHistory>,
  cliName: string,
) {
  const dir = process.env.IORI_TASK_HISTORY_SCREENSHOT_DIR;
  if (!dir) return;
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.screenshot({
    path: join(dir, "task-history-pc-1280-dark.png"),
    animations: "disabled",
  });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  await page.screenshot({
    path: join(dir, "task-history-pc-1280-light.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page
    .locator("[data-iori-board-agent]")
    .filter({ hasText: "Inspect display name" })
    .getByTitle("Task history")
    .first()
    .click();
  await expect(
    history.getByRole("button", { name: /Delegated/ }),
  ).toBeVisible();
  await page.screenshot({
    path: join(dir, "task-history-mobile-390-list.png"),
    animations: "disabled",
  });
  await history.getByRole("button", { name: /Delegated/ }).click();
  await expect(
    history.getByRole("button", { name: "Message list" }),
  ).toBeVisible();
  const candidateLine = history.getByText(
    new RegExp(`${cliName} · ${LONG_MODEL}`),
  );
  await expect(candidateLine).toBeVisible();
  await expect(candidateLine).toHaveCSS("text-overflow", "ellipsis");
  await expect(candidateLine).toHaveAttribute(
    "title",
    new RegExp(`${cliName} · ${LONG_MODEL}`),
  );
  const candidateBox = (await candidateLine.boundingBox())!;
  expect(candidateBox.height).toBeLessThanOrEqual(24);
  await page.screenshot({
    path: join(dir, "task-history-mobile-390-detail.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
}

async function expectImagePreview(history: ReturnType<typeof taskHistory>) {
  const image = history.locator('[data-iori-part="file-image"]');
  await expect(image).toBeVisible();
  await expect(image).not.toHaveJSProperty("naturalWidth", 0);
  await expect(
    history.locator('[data-iori-action="image-zoom-in"]'),
  ).toBeVisible();
}

test(
  "Boardで質問中の子の履歴を検索し、再読み込み後にRecordsから親の会話へ戻る",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, context, registeredApp: app }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const instructions = [
      "# Review scope",
      "Verify the signature.",
      ...Array.from({ length: 30 }, (_, i) => `Review package ${i + 1}.`),
      "## Final checks",
      "Record the signature.",
    ].join("\n\n");
    const delegate = await prepareReview(page, app, instructions);
    const parent = await delegate({ attachScreenshot: true });
    const board = page.getByRole("tab", { name: "Board", exact: true });
    await board.click();
    const row = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Review release" });
    const agent = row.getByTitle("Task history").first();
    const openTerminal = row.getByRole("button", {
      name: "Open Worker’s Terminal",
      exact: true,
    });
    await openTerminal.click();
    await expect(
      page.getByRole("tab", {
        name: "Worker · Review release",
        selected: true,
      }),
    ).toBeVisible();
    const child = await terminalId(visibleTerminal(page));
    await app.terminalText(child, "ACTOR_PROMPT:");
    const question = "Which key should I use?";
    await app.input(
      child,
      JSON.stringify({ id: "ask", command: ["ask", "--body", question] }) +
        "\r",
    );
    await app.terminalText(child, /ACTOR_RESULT:ask:.*"ok":true/);
    await board.click();
    await expect(row).toContainText("Awaiting the orchestrator's answer");
    const childId = (await row.getAttribute("data-iori-board-agent"))!;
    await agent.click();
    const history = taskHistory(page);
    const messages = history.getByRole("navigation", { name: "Message list" });
    const body = history.locator('[data-iori-part="issue-markdown"]');
    await expect(
      messages.getByRole("button", { name: /Delegated/ }),
    ).toBeFocused();
    await expect(
      messages.getByRole("heading", { name: "Worker", exact: true }),
    ).toBeVisible();
    await expect(
      history.getByRole("button", {
        name: "Open Worker’s Terminal",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      body.getByRole("heading", { name: "Review scope" }),
    ).toBeInViewport();
    const last = body.getByRole("heading", { name: "Final checks" });
    await expect(last).not.toBeInViewport();
    await history.getByRole("button", { name: "Headings" }).click();
    await page.getByRole("menuitemradio", { name: "Final checks" }).click();
    await expect(last).toBeInViewport();

    const search = history.getByRole("button", { name: "Search" });
    await search.click();
    const find = history.getByRole("textbox", { name: "Find" });
    await find.fill("signature");
    await expect(history.getByRole("search")).toContainText("2 / 2");
    await find.press("Enter");
    await expect(history.getByRole("search")).toContainText("1 / 2");
    await expect(body.getByText("Verify the signature.")).toBeInViewport();
    await find.press("Escape");

    const prevButton = history.getByRole("button", {
      name: "Previous",
      exact: true,
    });
    const nextButton = history.getByRole("button", {
      name: "Next",
      exact: true,
    });
    const prevBefore = (await prevButton.boundingBox())!;
    const nextBefore = (await nextButton.boundingBox())!;
    await history.getByRole("button", { name: /changes\.md/ }).click();
    await expect(body).toContainText("Updates are signed.");
    const prevAfter = (await prevButton.boundingBox())!;
    const nextAfter = (await nextButton.boundingBox())!;
    expect(Math.abs(prevAfter.y - prevBefore.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(nextAfter.y - nextBefore.y)).toBeLessThanOrEqual(1);
    await messages.getByRole("button", { name: /Delegated/ }).click();
    await expect(body).toContainText("Review scope");
    await history.getByRole("button", { name: /changes\.md/ }).click();
    await expect(body).toContainText("Updates are signed.");
    await page.keyboard.press("Escape");
    await expect(body).toContainText("Review scope");
    const screenshot = history.getByRole("button", { name: /review\.png/ });
    await screenshot.click();
    await expectImagePreview(history);
    await history.getByRole("button", { name: "100%" }).click();
    const scale = history.locator('[data-iori-part="image-scale"]');
    await expect(scale).toHaveText("100%");
    const disconnected = history.getByText(/History will reload automatically/);
    await app.setOffline(true);
    await expect(disconnected).toBeVisible();
    await expectImagePreview(history);
    await expect(scale).toHaveText("100%");
    await app.setOffline(false);
    await expect(disconnected).toBeHidden();
    await expect(scale).toHaveText("100%");
    await page.keyboard.press("Escape");
    await expect(screenshot).toBeFocused();
    await expect(body).toContainText("Review scope");
    await messages.getByRole("button", { name: /Question/ }).click();
    await expect(history.getByText("Worker → Orchestrator")).toBeVisible();
    await expect(body).toHaveText(question);
    await history.getByRole("button", { name: "Copy message" }).click();
    await search.click();
    await find.press("Control+v");
    await expect(find).toHaveValue(question);
    await find.press("Escape");

    const expand = history.getByRole("button", {
      name: "Maximize",
      exact: true,
    });
    const restore = history.getByRole("button", {
      name: "Unmaximize",
      exact: true,
    });
    await expand.click();
    await expect(restore).toBeVisible();
    await history
      .getByRole("button", { name: "Open in a separate window" })
      .click();
    await expect(page.locator("html:fullscreen")).toHaveCount(1);
    await history
      .getByRole("button", { name: "Return to main window" })
      .click();
    await expect(page.locator("html:fullscreen")).toHaveCount(0);

    // Finishing while history is open moves the child into the collapsed finished list
    // and closing history restores focus to that collapsible trigger inside the viewport.
    const originalSize = page.viewportSize()!;
    await page.setViewportSize({ width: 960, height: 540 });
    await app.input(
      parent,
      JSON.stringify({
        id: "goal",
        command: ["plan", "goal", "--file", "review.md"],
      }) + "\r",
    );
    await app.input(
      parent,
      JSON.stringify({
        id: "finish",
        command: [
          "finish",
          childId,
          "--decision",
          "accept",
          "--reason",
          "Verified",
          "--worktree",
          "keep",
        ],
      }) + "\r",
    );
    await expect(
      history.getByText("Accepted", { exact: true }).first(),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    const finishedToggle = page.locator('[data-iori-action="board-finished"]');
    await expect(finishedToggle).toBeFocused();
    await expect(finishedToggle).toBeInViewport();
    await page.setViewportSize(originalSize);
    await finishedToggle.click();
    await row
      .getByRole("button", {
        name: "Open Worker’s Terminal (read-only)",
        exact: true,
      })
      .click();
    await expect(
      visibleTerminal(page).getByText("Read-only", { exact: true }),
    ).toBeVisible();
    await expect(history).toBeHidden();

    await page.reload();
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page.getByRole("button", { name: "Records", exact: true }).click();
    await page
      .getByRole("table", { name: "Worker", exact: true })
      .getByRole("button", { name: app.cliId })
      .click();
    await page
      .locator("[data-iori-record-task]")
      .filter({ hasText: "Review release" })
      .click();
    await expect(body).toContainText("Review scope");
    await restore.click();
    await expect(expand).toBeVisible();
    await history
      .getByRole("button", { name: "Open orchestrator conversation" })
      .click();
    await expect(
      page.getByRole("tab", { name: app.cliId, exact: true, selected: true }),
    ).toBeVisible();
  },
);

test(
  "Boardで履歴を開いたまま子を停止すると状態とTerminalの読み取り専用表示が更新される",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const delegate = await prepareReview(page, app, "Check the notes.");
    const parent = await delegate();
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    const row = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Review release" });
    const childId = await row.getAttribute("data-iori-board-agent");
    await row.getByTitle("Task history").first().click();
    const history = taskHistory(page);
    await expect(
      history.getByRole("button", {
        name: "Open Worker’s Terminal",
        exact: true,
      }),
    ).toBeVisible();
    await app.input(
      parent,
      JSON.stringify({ id: "stop", command: ["stop", childId] }) + "\r",
    );
    await expect(
      history.getByRole("button", {
        name: "Open Worker’s Terminal (read-only)",
        exact: true,
      }),
    ).toBeVisible();
    await expect(history).toContainText("Stopped");
  },
);

test(
  "スマホでタスクの履歴の添付から本文、一覧、Boardの元の行へ戻り、子のTerminalを開く",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const delegate = await prepareReview(page, app, "Check the notes.", true);
    await delegate({ attachScreenshot: true });
    await page
      .getByRole("navigation", { name: "Workspace" })
      .getByRole("button", { name: "Board" })
      .tap();
    const row = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Review release" });
    const trigger = row.getByTitle("Task history").first();
    await trigger.tap();
    const history = taskHistory(page);
    const message = history
      .getByRole("navigation", { name: "Message list" })
      .getByRole("button", { name: /Delegated.*Attachments 2/ });
    const body = history.locator('[data-iori-part="issue-markdown"]');
    await expect(message).toBeVisible();
    await expect(body).toBeHidden();
    await message.tap();
    await expect(body).toHaveText("Check the notes.");
    const file = history.getByRole("button", { name: /changes\.md/ });
    await file.tap();
    await expect(body).toContainText("Updates are signed.");
    await app.back(page);
    await expect(body).toHaveText("Check the notes.");
    await expect(file).toBeFocused();
    const screenshot = history.getByRole("button", { name: /review\.png/ });
    await screenshot.tap();
    await expectImagePreview(history);
    await app.back(page);
    await expect(screenshot).toBeFocused();
    await expect(body).toHaveText("Check the notes.");
    await app.back(page);
    await expect(message).toBeFocused();
    await expect(body).toBeHidden();
    await history.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(history).toBeHidden();
    await expect(trigger).toBeFocused();
    await row
      .getByRole("button", { name: "Open Worker’s Terminal", exact: true })
      .tap();
    await expect(visibleTerminal(page)).toBeVisible();
    await expect(
      page.locator('[data-iori-part="mobile-location"]'),
    ).toContainText("Review release");
    await expect(history).toBeHidden();
  },
);

test(
  "CLIのIDと表示名が異なる定義で実行中の履歴に正式表示名と長いモデル名全文が表示され、旧Host相当の応答でも壊れない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const cliId = "scripted-long-cli";
    const cliName = "OpenCode Custom";
    const script = fileURLToPath(
      new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
    );
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: cliId,
        name: cliName,
        command: { shell: `'${process.execPath}' '${script}'` },
        launch: { model: ["--model", "{model}"] },
        models: { candidates: [LONG_MODEL] },
      }),
    });
    const { saved } = await app.request("teams.create", {
      definition: {
        name: "Display CLI team",
        description: "",
        instruction: "",
        parent: {
          id: "parent",
          cli: app.cliId,
          model: "",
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
            split: true,
            instruction: "",
            request: "",
            report: "",
            candidates: {
              high: [],
              medium: [
                {
                  id: "worker-long",
                  cli: cliId,
                  model: LONG_MODEL,
                  effort: "xhigh",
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
    await app.request("teams.settings", {
      defaultTeam: saved.id,
      limits: {},
    });
    await app.open(page);
    await openFolder(page, app);
    await app.files({ "task.md": "# Scope\n\nVerify full model label." });
    await launch(page, "Display CLI team");
    const parent = await terminalId(visibleTerminal(page));
    await app.terminalText(parent, "ACTOR_PROMPT:");
    await app.input(
      parent,
      JSON.stringify({
        id: "delegate",
        command: [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "Inspect display name",
          "--worktree",
          "parent",
          "--file",
          "task.md",
        ],
      }) + "\r",
    );
    await app.terminalText(parent, /ACTOR_RESULT:delegate:.*"ok":true/);
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    const row = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Inspect display name" });
    await row.getByTitle("Task history").first().click();
    const history = taskHistory(page);
    const messages = history.getByRole("navigation", { name: "Message list" });
    await expect(
      messages.getByRole("heading", { name: "Worker", exact: true }),
    ).toBeVisible();
    await expect(history.getByText("Difficulty Medium")).toBeVisible();
    await expect(messages.getByText(cliName, { exact: true })).toBeVisible();
    await expect(messages.getByText(cliId, { exact: true })).toHaveCount(0);
    const modelLine = messages.getByText(
      new RegExp(
        `${LONG_MODEL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · xhigh`,
      ),
    );
    await expect(modelLine).toBeVisible();
    await expect(modelLine).toHaveCSS("text-overflow", "clip");
    const navBox = (await messages.boundingBox())!;
    const modelBox = (await modelLine.boundingBox())!;
    expect(modelBox.x + modelBox.width).toBeLessThanOrEqual(
      navBox.x + navBox.width + 1,
    );
    await captureTaskHistoryScreenshots(page, history, cliName);
    await page.keyboard.press("Escape");

    // Verify old-Host response missing optional fields (difficulty, cli, cliName, workMs, tokens, changes).
    const bridge = new URL(app.url).searchParams.get("iori-bridge")!;
    const strippedRequests = new Set<number>();
    await page.routeWebSocket(bridge, (route) => {
      const server = route.connectToServer();
      route.onMessage((data) => {
        try {
          const message = JSON.parse(String(data)) as {
            id?: number;
            command?: string;
            args?: { json?: string };
          };
          if (
            message.command === "native_request" &&
            message.args?.json &&
            message.id !== undefined &&
            JSON.parse(message.args.json).method === "teams.task.events"
          ) {
            strippedRequests.add(message.id);
          }
        } catch {
          /* Non-JSON frame. */
        }
        server.send(data);
      });
      server.onMessage((data) => {
        try {
          const message = JSON.parse(String(data)) as {
            id?: number;
            result?: string;
          };
          if (
            message.id !== undefined &&
            strippedRequests.delete(message.id) &&
            typeof message.result === "string"
          ) {
            const envelope = JSON.parse(message.result) as {
              ok?: boolean;
              result?: {
                task?: Record<string, unknown>;
                participants?: Record<string, unknown>[];
                events?: Record<string, unknown>[];
                undatedEvents?: Record<string, unknown>[];
              };
            };
            if (envelope.ok && envelope.result) {
              const payload = envelope.result;
              delete payload.task?.difficulty;
              for (const participant of payload.participants ?? []) {
                delete participant.cli;
                delete participant.workMs;
                delete participant.tokens;
                delete participant.changes;
                const candidate = participant.candidate as
                  Record<string, unknown> | undefined;
                if (candidate) delete candidate.cliName;
              }
              for (const event of [
                ...(payload.events ?? []),
                ...(payload.undatedEvents ?? []),
              ]) {
                const candidate = event.candidate as
                  Record<string, unknown> | undefined;
                if (candidate) delete candidate.cliName;
              }
              route.send(
                JSON.stringify({
                  ...message,
                  result: JSON.stringify(envelope),
                }),
              );
              return;
            }
          }
        } catch {
          /* Non-JSON frame. */
        }
        route.send(data);
      });
    });
    await page.reload();
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    await row.getByTitle("Task history").first().click();
    await expect(
      messages.getByRole("heading", { name: "Worker", exact: true }),
    ).toBeVisible();
    await expect(history.getByText(/Difficulty /)).toHaveCount(0);
    await expect(messages.getByText(cliId, { exact: true })).toBeVisible();
    await expect(modelLine).toBeVisible();
  },
);

test(
  "複数の担当があるタスクの履歴は4段の見出しに担当順・作業時間・トークン量と変更量を表示する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const cliId = "scripted-tokens-cli";
    const cliName = "OpenCode Custom";
    const script = fileURLToPath(
      new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
    );
    const uploadId = randomUUID();
    const tokensScript = [
      'let input = "";',
      "for await (const chunk of process.stdin) input += chunk;",
      "JSON.parse(input);",
      "console.log(JSON.stringify({ input: 1200, output: 800 }));",
    ].join("\n");
    await app.request("cli.definition.file.write", {
      uploadId,
      first: true,
      data: Buffer.from(tokensScript).toString("base64"),
    });
    await app.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: cliId,
        name: cliName,
        command: { shell: `'${process.execPath}' '${script}'` },
        launch: { model: ["--model", "{model}"] },
        models: { candidates: [LONG_MODEL] },
        tokens: { script: "tokens.mjs" },
        hooks: {
          format: "claude-settings",
          file: join(app.folder, "tokens-settings.json"),
          sessionId: "session_id",
          rules: [
            { event: "SessionStart", state: "idle" },
            { event: "UserPromptSubmit", state: "active" },
            { event: "Stop", state: "done" },
          ],
        },
      }),
      files: [{ name: "tokens.mjs", uploadId }],
    });
    await repository(app.folder);
    const { saved } = await app.request("teams.create", {
      definition: {
        name: "Four tier team",
        description: "",
        instruction: "",
        parent: {
          id: "parent",
          cli: app.cliId,
          model: "",
          tools: [],
          minimum: "",
        },
        roles: [
          {
            id: "worker",
            name: "Worker",
            when: "",
            limit: "",
            reuse: false,
            split: true,
            instruction: "",
            request: "",
            report: "",
            candidates: {
              high: [],
              medium: [
                {
                  id: "worker-long",
                  cli: cliId,
                  model: LONG_MODEL,
                  effort: "xhigh",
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
    await app.request("teams.settings", {
      defaultTeam: saved.id,
      limits: {},
    });
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Four tier team");
    const parent = await terminalId(visibleTerminal(page));
    await app.terminalText(parent, "ACTOR_PROMPT:");
    const delegation = await actorCommand(app, parent, "delegate", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Check release",
      "--worktree",
      "parent",
      "--body",
      "Inspect the release.",
    ]);
    const firstChild = delegation.data!.child!;
    await page
      .getByRole("button", { name: "Expand Board", exact: true })
      .click();
    await expect(
      page.locator(`[data-iori-child-id="${firstChild}"]`),
    ).toHaveAttribute("data-iori-child-state", "running");
    await app.files({ "notes.md": "# Changed notes\n" });
    const revision = await actorCommand(app, parent, "revise", [
      "send",
      firstChild,
      "--kind",
      "revise",
      "--body",
      "Check again.",
    ]);
    const secondChild = revision.data!.child!;
    await expect(
      page.locator(`[data-iori-child-id="${secondChild}"]`),
    ).toHaveAttribute("data-iori-child-state", "running");
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-board"]').click();
    const row = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Check release" });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Revisions 1");
    await row
      .getByRole("button", { name: "Open Worker’s Terminal", exact: true })
      .click();
    const secondTerminal = await terminalId(visibleTerminal(page));
    await app.terminalText(secondTerminal, "ACTOR_PROMPT:");
    await actorCommand(app, secondTerminal, "report", [
      "report",
      "--body",
      "Checked again.",
    ]);

    await page.locator('[data-iori-tab-kind="board"]').click();
    await row.getByTitle("Task history").first().click();
    const history = taskHistory(page);
    await expect(history.getByText("Difficulty Medium")).toBeVisible();
    const firstHeading = history.getByRole("heading", {
      name: "Worker #1",
      exact: true,
    });
    const secondHeading = history.getByRole("heading", {
      name: "Worker #2",
      exact: true,
    });
    await expect(firstHeading).toBeVisible();
    await expect(secondHeading).toBeVisible();
    const firstBlock = firstHeading.locator("xpath=../..");
    await expect(
      firstHeading.locator("xpath=..").getByText("Stopped", { exact: true }),
    ).toBeVisible();
    await expect(firstBlock.getByText("Pending", { exact: true })).toHaveCount(
      0,
    );
    await expect(firstBlock.locator("time")).toHaveText(/\d+[smh]/);
    await expect(firstBlock.getByText(cliName, { exact: true })).toBeVisible();
    await expect(
      firstBlock.getByText(
        new RegExp(
          `${LONG_MODEL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · xhigh`,
        ),
      ),
    ).toBeVisible();
    await expect(
      firstBlock.getByText("2k tokens", { exact: true }),
    ).toBeVisible();
    await expect(firstBlock.getByText(/^\+\d+$/)).toBeVisible();
    await expect(firstBlock.getByText(/^−\d+$/)).toBeVisible();
    await expect(firstBlock.getByText(/^· \d+ files?$/)).toBeVisible();
  },
);

async function openParallelDelegations(
  page: Page,
  app: App,
  titles: string[],
  mobile = false,
) {
  await createTeam(app, { name: "Parallel team" });
  await app.open(page);
  await openFolder(page, app, mobile);
  await launch(page, "Parallel team");
  const parent = await terminalId(visibleTerminal(page));
  await app.terminalText(parent, "ACTOR_PROMPT:");
  await actorCommand(app, parent, "add", [
    "plan",
    "add",
    "--title",
    "Build the release",
  ]);
  for (const [index, title] of titles.entries())
    await actorCommand(app, parent, `delegate-${index}`, [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      title,
      "--worktree",
      "parent",
      "--plan",
      "1",
      "--body",
      `Instructions: ${title}`,
    ]);
  const history = taskHistory(page);
  return {
    task: page.locator('[data-iori-plan-task="1"]'),
    history,
    body: history.locator('[data-iori-part="issue-markdown"]'),
    switcher: history.locator(
      '[data-iori-action="task-history-delegation-switcher"]',
    ),
  };
}

test(
  "PCのPlanのCLIアイコンと残りのメニューから選んだ委譲の履歴を開き、開いたまま別の委譲に切り替えられる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { task, history, body, switcher } = await openParallelDelegations(
      page,
      app,
      ["Build Linux", "Build macOS", "Build Windows", "Build Web"],
    );
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    const icons = task.locator('[data-iori-action="board-plan-cli-history"]');
    await expect(icons).toHaveCount(2);
    const second = task.getByRole("button", { name: /Worker #2/ });
    await second.click();
    await expect(body).toHaveText("Instructions: Build macOS");

    const openParent = history.getByRole("button", {
      name: "Open orchestrator conversation",
    });
    await expect(openParent).toBeEnabled();
    const footer = await openParent.boundingBox();
    await app.faults.hold("teams.task.events");
    await switcher.click();
    await page.getByRole("menuitemradio", { name: /Worker #1/ }).click();
    await expect(openParent).toBeDisabled();
    expect(await openParent.boundingBox()).toEqual(footer);
    await app.faults.clear();
    await expect(body).toHaveText("Instructions: Build Linux");
    await expect(switcher).toContainText("Worker #1");
    // Focus stays on the switcher, so the dialog was not closed and reopened.
    await expect(switcher).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(history).toBeHidden();
    await expect(second).toBeFocused();

    const more = task.locator('[data-iori-action="board-plan-more-history"]');
    await expect(more).toHaveText("+2");
    await more.click();
    await page.getByRole("menuitem", { name: /Worker #4/ }).click();
    await expect(body).toHaveText("Instructions: Build Web");
  },
);

test(
  "スマホではPlanの行から履歴を開き、開いたまま別の委譲に切り替えられる",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { task, history, body, switcher } = await openParallelDelegations(
      page,
      app,
      ["Build Linux", "Build macOS"],
      true,
    );
    await page
      .getByRole("navigation", { name: "Workspace" })
      .getByRole("button", { name: "Board" })
      .tap();
    const row = task.locator('[data-iori-action="board-plan-task-history"]');
    await expect(row).toBeVisible();
    await expect(
      task.locator('[data-iori-action="board-plan-cli-history"]'),
    ).toHaveCount(0);
    await row.tap();
    await expect(history).toContainText("Build macOS");
    await switcher.tap();
    await page.getByRole("menuitemradio", { name: /Worker #1/ }).tap();
    await expect(history).toContainText("Build Linux");
    await expect(switcher).toBeFocused();
    await history.getByRole("button", { name: /Delegated/ }).tap();
    await expect(body).toHaveText("Instructions: Build Linux");
  },
);

test(
  "スマホのRecordsの詳細からブラウザーの「戻る」で一覧へ戻る",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const delegate = await prepareReview(page, app, "Check the notes.", true);
    await delegate();
    await page.getByRole("button", { name: "Back to list" }).tap();
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .tap();
    await page.getByRole("button", { name: "Records", exact: true }).tap();
    const candidate = page
      .getByRole("table", { name: "Worker", exact: true })
      .getByRole("button", { name: app.cliId });
    await candidate.tap();
    const task = page
      .locator("[data-iori-record-task]")
      .filter({ hasText: "Review release" });
    await expect(task).toBeVisible();
    await app.back(page);
    await expect(task).toBeHidden();
    await expect(candidate).toBeVisible();
    await app.back(page);
    await expect(candidate).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Records", exact: true }),
    ).toBeVisible();
  },
);
