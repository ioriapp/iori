import { prepareReview, taskHistory } from "./fixtures/task-history.ts";
import { expect, terminalId, test, visibleTerminal } from "./fixtures/test.ts";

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
    await delegate();
    const board = page.getByRole("tab", { name: "Board", exact: true });
    await board.click();
    const row = page
      .locator("[data-iori-board-agent]")
      .filter({ hasText: "Review release" });
    const agent = row.getByRole("button", { name: /Review release/ });
    await agent.click();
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
    await agent.click();
    await expect(
      page.getByRole("tab", {
        name: "Worker · Review release",
        selected: true,
      }),
    ).toBeVisible();
    await board.click();

    await row.getByRole("button", { name: "History" }).click();
    const history = taskHistory(page);
    const messages = history.getByRole("navigation", { name: "Message list" });
    const body = history.locator('[data-iori-part="issue-markdown"]');
    await expect(
      messages.getByRole("button", { name: /Delegated/ }),
    ).toBeFocused();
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
    await messages.getByRole("button", { name: /Question/ }).click();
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
  "スマホでタスクの履歴の添付から本文、一覧、Boardの履歴ボタンへ戻る",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const delegate = await prepareReview(page, app, "Check the notes.", true);
    await delegate();
    await page
      .getByRole("navigation", { name: "Workspace" })
      .getByRole("button", { name: "Board" })
      .tap();
    await page.getByRole("tab", { name: /Agents/ }).tap();
    const trigger = page.getByRole("button", { name: "History", exact: true });
    await trigger.tap();
    const history = taskHistory(page);
    const message = history
      .getByRole("navigation", { name: "Message list" })
      .getByRole("button", { name: /Delegated.*Attachments 1/ });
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
    await app.back(page);
    await expect(message).toBeFocused();
    await expect(body).toBeHidden();
    await history.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(history).toBeHidden();
    await expect(trigger).toBeFocused();
  },
);
