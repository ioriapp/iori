import type { Page } from "@playwright/test";
import { createTeam, launch, openPath, sidebar } from "./fixtures/journeys.ts";
import {
  type App,
  expect,
  openFolder,
  terminalId,
  test,
  visibleTerminal,
} from "./fixtures/test.ts";

const title = "Verify the release packages and upgrade instructions";

async function startTask(
  page: Page,
  app: App,
  { mobile = false, kitty = false } = {},
) {
  await createTeam(app, { name: "Release team" });
  await app.open(page);
  await openFolder(page, app, mobile);
  await launch(page, "Release team");
  const terminal = visibleTerminal(page);
  const parent = await terminalId(terminal);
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
        title,
        "--worktree",
        "parent",
        "--body",
        "Check the packages.",
      ],
    }) + "\r",
  );
  await app.terminalText(parent, /ACTOR_RESULT:delegate:.*"ok":true/);
  await sidebar(page, mobile);
  await page.getByRole("button", { name: "Expand Board", exact: true }).click();
  const row = page.locator("[data-iori-child-id]").filter({ hasText: title });
  await expect(row).toHaveAttribute("data-iori-child-state", "running");
  await row.getByRole("button").first().click();
  await expect(terminal).not.toHaveAttribute("data-iori-terminal-id", parent);
  const child = await terminalId(terminal);
  await app.terminalText(child, "ACTOR_PROMPT:");
  await sidebar(page, mobile);
  await page.locator(`[data-iori-terminal-row="${parent}"]`).click();
  await expect(terminal).toHaveAttribute("data-iori-terminal-id", parent);
  await app.input(
    parent,
    JSON.stringify({ id: "edit", edit: kitty ? "kitty" : true }) + "\r",
  );
  await app.terminalText(parent, "EDITOR_READY");
  const input = terminal.getByRole("textbox", { name: "Terminal input" });
  const bar = terminal
    .getByRole("status")
    .filter({ hasText: "1 pending notification" });
  const report = async () => {
    await app.input(
      child,
      JSON.stringify({
        id: "report",
        command: ["report", "--body", "Verified"],
      }) + "\r",
    );
    await expect(bar).toBeVisible();
  };
  return { terminal, parent, input, bar, report };
}

function details(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Pending notifications" });
  return {
    trigger: visibleTerminal(page).getByRole("button", {
      name: "Details",
      exact: true,
    }),
    dialog,
    close: dialog.getByRole("button", { name: "Close" }),
    send: dialog.getByRole("button", { name: "Send now" }),
    board: dialog.getByRole("button", { name: "Open Board" }),
    warning: dialog.getByText("Unsent input will be sent too."),
  };
}

test(
  "子の報告が届いても入力を続けられ、詳細を閉じてEnterを押すと入力の後に報告が届く",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    let resizes = 0;
    page.on("websocket", (socket) => {
      socket.on("framesent", ({ payload }) => {
        if (typeof payload !== "string" || !payload.includes("terminal.resize"))
          return;
        const { command, args } = JSON.parse(payload);
        if (
          command === "native_terminal_write" &&
          JSON.parse(args.json).kind === "terminal.resize"
        )
          resizes++;
      });
    });
    const { terminal, parent, input, bar, report } = await startTask(page, app);
    await input.pressSequentially("draft");
    await app.terminalText(parent, "draft");
    const screen = terminal.locator('[data-iori-part="terminal-screen"]');
    const height = (await screen.boundingBox())!.height;
    const rows = (await terminal.getAttribute("data-iori-rows"))!;
    const checkSize = async () => {
      expect((await screen.boundingBox())!.height).toBe(height);
      await expect(terminal).toHaveAttribute("data-iori-rows", rows);
      expect(resizes).toBe(0);
    };
    resizes = 0;
    await report();
    await checkSize();
    await expect(input).toBeFocused();
    const { trigger, dialog, close, send, board, warning } = details(page);
    await trigger.click();
    await expect(close).toBeFocused();
    await expect(dialog.getByText("Report", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Worker", { exact: true })).toBeVisible();
    await expect(dialog.getByText(title)).toBeVisible();
    await expect(warning).toBeVisible();
    await expect(send).toBeEnabled();
    await expect(board).toBeEnabled();
    await close.click();
    await expect(input).toBeFocused();
    await page.keyboard.press("Enter");
    await app.terminalText(
      parent,
      /SUBMITTED:draft\r?\n.*SUBMITTED:\[iori\].+reported/s,
    );
    await expect(bar).toHaveCount(0);
    await checkSize();
  },
);

const draftToClear = "draft";
for (const { key, presses, kitty } of [
  { key: "Backspace", presses: draftToClear.length, kitty: false },
  { key: "Control+u", presses: 1, kitty: true },
])
  test(
    `保留中に ${key} で全て消すと報告が届きバーが消える`,
    { tag: "@desktop" },
    async ({ page, registeredApp: app }) => {
      const { parent, input, bar, report } = await startTask(page, app, {
        kitty,
      });
      await input.pressSequentially(draftToClear);
      await app.terminalText(parent, draftToClear);
      await report();
      for (let i = 0; i < presses; i++) await page.keyboard.press(key);
      await app.terminalText(parent, /SUBMITTED:\[iori\].+reported/);
      await expect(bar).toHaveCount(0);
    },
  );

test(
  "保留中の通知を送信できなかったときは詳細から再試行できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const { parent, input, bar, report } = await startTask(page, app);
    await input.pressSequentially("draft");
    await app.terminalText(parent, "draft");
    await report();
    const { trigger, dialog, send } = details(page);
    await trigger.click();
    await app.faults.fail("terminal.notifications.send");
    await send.click();
    await expect(dialog.getByRole("alert")).toHaveText("Could not send.");
    await app.faults.clear();
    await send.click();
    await expect(dialog).toBeHidden();
    await expect(bar).toHaveCount(0);
    await app.terminalText(parent, /SUBMITTED:draft\[iori\].+reported/);
  },
);

test(
  "IME変換中は通知を手動送信できず、確定した文字を送信した後に報告が届く",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app, isMobile: mobile }) => {
    // Opening a modal in the composing window would commit the IME on blur.
    const { page: editor, app: other } = await app.addDevice();
    const { parent, input, bar, report } = await startTask(editor, other);
    await app.open(page);
    await openPath(page, app.folder, app.hostKey, mobile);
    await sidebar(page, mobile);
    await page.locator(`[data-iori-terminal-row="${parent}"]`).click();
    const { trigger, dialog, close, send, board, warning } = details(page);
    await input.focus();
    const ime = await editor.context().newCDPSession(editor);
    await ime.send("Input.imeSetComposition", {
      text: "へんかん",
      selectionStart: 4,
      selectionEnd: 4,
    });
    await report();
    await expect(input).toBeFocused();
    await trigger.click();
    await expect(dialog).toBeVisible();
    await expect(send).toHaveCount(0);
    await expect(warning).toHaveCount(0);
    const footer = dialog.locator('[data-slot="dialog-footer"]');
    const frame = (await footer.boundingBox())!;
    const button = (await close.boundingBox())!;
    expect(button.x + button.width).toBe(frame.x + frame.width);
    const bottom = (await board.boundingBox())!;
    // The first and last touch targets reserve the same outer margin.
    expect(button.y - frame.y).toBe(
      frame.y + frame.height - bottom.y - bottom.height,
    );
    await editor.keyboard.insertText("変換");
    await app.terminalText(parent, "変換");
    await expect(send).toBeEnabled();

    // If Send disappears between press and release, the dialog must stay open.
    await send.hover();
    await page.mouse.down();
    await expect(send).toBeFocused();
    await ime.send("Input.imeSetComposition", {
      text: "ちゅう",
      selectionStart: 3,
      selectionEnd: 3,
    });
    await expect(send).toHaveCount(0);
    await page.mouse.up();
    await expect(close).toBeFocused();
    await editor.keyboard.insertText("中");
    await app.terminalText(parent, "変換中");
    await expect(send).toBeEnabled();

    // The other device starts composing again before the Host receives Send now.
    await app.faults.hold("terminal.notifications.send");
    await send.click();
    await expect(send).toBeDisabled();
    await ime.send("Input.imeSetComposition", {
      text: "です",
      selectionStart: 2,
      selectionEnd: 2,
    });
    await expect(send).toHaveCount(0);
    await app.faults.clear();
    await expect(dialog.getByRole("alert")).toHaveText("Could not send.");
    await expect(dialog).toBeVisible();
    await editor.keyboard.insertText("です");
    await app.terminalText(parent, "変換中です");
    await editor.keyboard.press("Enter");
    await app.terminalText(
      parent,
      /SUBMITTED:変換中です\r?\n.*SUBMITTED:\[iori\].+reported/s,
    );
    await expect(bar).toHaveCount(0);
    await expect(dialog).toBeHidden();
  },
);

test(
  "スマホでTerminal右上から保留中の通知を開閉し、Boardを開く",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const { terminal, parent, input, bar, report } = await startTask(
      page,
      app,
      { mobile: true },
    );
    await terminal.getByRole("button", { name: "Switch to live input" }).tap();
    await input.pressSequentially("draft");
    await app.terminalText(parent, "draft");
    const screen = terminal.locator('[data-iori-part="terminal-screen"]');
    const output = (await screen.boundingBox())!;
    const rows = (await terminal.getAttribute("data-iori-rows"))!;
    await report();
    await expect(bar).toBeInViewport({ ratio: 1 });
    expect((await screen.boundingBox())!.height).toBe(output.height);
    await expect(terminal).toHaveAttribute("data-iori-rows", rows);
    const notice = (await bar.boundingBox())!;
    expect(notice.y).toBeGreaterThanOrEqual(output.y);
    expect(notice.y + notice.height).toBeLessThan(output.y + output.height / 2);
    expect(notice.x + notice.width).toBeLessThanOrEqual(
      output.x + output.width,
    );
    const { trigger, dialog, close, board } = details(page);
    await trigger.tap();
    await expect(dialog.getByText(title)).toBeInViewport({ ratio: 1 });
    await close.tap();
    await expect(dialog).toBeHidden();
    await trigger.tap();
    await board.tap();
    await expect(dialog).toBeHidden();
    await expect(
      page
        .locator('[data-iori-view="board"]')
        .getByText(title, { exact: true }),
    ).toBeVisible();
  },
);
