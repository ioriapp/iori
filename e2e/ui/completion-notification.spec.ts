import {
  test,
  expect,
  openFolder,
  terminalId,
  visibleTerminal,
} from "./fixtures/test.ts";
import { notificationRequests } from "./fixtures/browser.ts";
import { launch } from "./fixtures/journeys.ts";

test(
  "通知の移動を中止でき、連続通知は最後の会話だけを開き、対象がなくなっても操作を続けられる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    // An older worker can deliver a click without a preparation message.
    await page.addInitScript(() => {
      document.addEventListener("test-click", (event) => {
        const { ioriHostKey, ioriTerminalId } = (event.target as HTMLElement)
          .dataset;
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent("message", {
            data: {
              type: "iori:notification-click",
              target: { hostKey: ioriHostKey, terminalId: ioriTerminalId },
            },
          }),
        );
      });
    });
    await app.files({ "notes.md": "# Old notes\n" });
    await app.open(page);
    await openFolder(page, app, true);
    await launch(page, app.cliId);
    const first = await terminalId(visibleTerminal(page));
    await launch(page, app.cliId);
    const second = await terminalId(visibleTerminal(page));
    const click = (id: string) =>
      page
        .locator(`[data-iori-view="terminal"][data-iori-terminal-id="${id}"]`)
        .dispatchEvent("test-click");
    const loading = page.getByRole("status").filter({ hasText: "Loading" });
    const files = page.getByRole("tree", { name: "Files" });
    const filesButton = page.getByRole("button", {
      name: "Files",
      exact: true,
    });
    await filesButton.tap();
    await expect(files).toBeVisible();
    await app.faults.hold("terminal.list");
    await click(first);
    await expect(loading).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(loading).toBeHidden();
    await expect(files).toBeVisible();

    await click(first);
    await expect(loading).toBeVisible();
    await click(second);
    await app.faults.clear();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      second,
    );
    await expect(loading).toBeHidden();

    await filesButton.tap();
    await expect(files).toBeVisible();
    await app.faults.hold("terminal.list");
    await click(first);
    await expect(loading).toBeVisible();
    await app.request("terminal.close", { terminalId: first, confirm: true });
    await expect(loading).toBeHidden();
    await app.faults.clear();
    await files.getByRole("treeitem", { name: "notes.md" }).tap();
    await expect(
      page.getByRole("heading", { name: "Old notes" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Open sidebar" }).tap();
    await page.getByRole("button", { name: "Settings", exact: true }).tap();
    await page.getByRole("button", { name: "Connection", exact: true }).tap();
    const relay = page.getByLabel("Relay URL");
    await relay.fill("https://relay.example.test");
    const confirm = page.getByRole("dialog", { name: "Save changes?" });
    await click(second);
    await confirm.getByRole("button", { name: "Cancel" }).tap();
    await expect(loading).toBeHidden();
    await expect(relay).toHaveValue("https://relay.example.test");

    await app.faults.fail("host.relay.set");
    await click(second);
    await confirm.getByRole("button", { name: "Save", exact: true }).tap();
    await expect(confirm).toBeHidden();
    await expect(loading).toBeHidden();
    await expect(relay).toBeEditable();
    await expect(relay).toHaveValue("https://relay.example.test");
  },
);

test(
  "見ていないCLIの完了をnativeの境界へ要求し設定で切ると要求しない（OS表示は対象外）",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const notifications = await notificationRequests(page);
    await app.open(page);
    await openFolder(page, app);
    await launch(page, app.cliId);
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "ACTOR_READY");
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-files"]').click();
    const row = page.locator(`[data-iori-terminal-row="${id}"]`);
    const done = row.getByRole("img", { name: "Done", exact: true });
    const active = row.getByRole("img", { name: "Running", exact: true });
    const work = async (name: string) => {
      await app.input(
        id,
        JSON.stringify({ id: name, hook: "UserPromptSubmit" }) + "\r",
      );
      await expect(active).toBeVisible();
    };
    const complete = async (name: string) => {
      await app.input(
        id,
        JSON.stringify({
          id: name,
          hook: "Stop",
        }) + "\r",
      );
      await expect(done).toBeVisible();
    };
    const toggleNotifications = async () => {
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page
        .getByRole("button", { name: "Notifications", exact: true })
        .click();
      await page
        .getByRole("switch", {
          name: "Completion and failure notifications",
          exact: true,
        })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Close", exact: true })
        .click();
    };
    await work("first");
    await complete("First completion");
    const first = {
      title: `project - ${app.cliId} Done`,
      body: app.cliId,
      target: { hostKey: app.hostKey, terminalId: id },
    };
    await notifications.expectRequests([first]);
    await toggleNotifications();
    await work("disabled");
    await complete("Disabled completion");
    // The next delivered notification confirms processing continued after the disabled one.
    await toggleNotifications();
    await work("enabled");
    await complete("Enabled completion");
    await notifications.expectRequests([first, first]);
  },
);
