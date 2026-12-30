import { prepareReview, taskHistory } from "./fixtures/task-history.ts";
import { expect, terminalId, test, visibleTerminal } from "./fixtures/test.ts";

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
    const agent = row.getByRole("button", { name: /Review release/ });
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
      messages.getByRole("heading", { name: /^Worker · / }),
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

    // The long goal puts the finished group below the fold on a single-column Board.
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
    const finished = page.locator('[data-iori-action="board-finished"]');
    await expect(finished).toHaveAttribute("aria-expanded", "false");
    await expect(history).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(finished).toBeFocused();
    await expect(finished).toBeInViewport();
    await page.setViewportSize(originalSize);
    await finished.click();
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
    await row.getByRole("button", { name: /Review release/ }).click();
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
    await page.getByRole("tab", { name: /Agents/ }).tap();
    const row = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Review release" });
    const trigger = row.getByRole("button", { name: /Review release/ });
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
