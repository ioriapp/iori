import { launch } from "./fixtures/journeys.ts";
import {
  test,
  expect,
  openFolder,
  terminalId,
  visibleTerminal,
} from "./fixtures/test.ts";

test.use({ hostEnvironment: { IORI_TEST_REPEATED_OUTPUT_POLL_MS: "200" } });

test(
  "出力の繰り返しの通知をオンにして、通知から会話を開くと強調が消える",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog");
    await settings
      .getByRole("button", { name: "Notifications", exact: true })
      .click();
    const toggle = settings.getByRole("switch", {
      name: "Notify about repeated output (Experimental)",
    });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await settings.getByRole("button", { name: "Close", exact: true }).click();

    await launch(page, app.cliId);
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "ACTOR_READY");
    await page.getByRole("tab", { name: "Files", exact: true }).click();
    await app.input(
      id,
      JSON.stringify({
        id: "work",
        hook: "UserPromptSubmit",
        repeatOutput: true,
      }) + "\r",
    );
    const notice = page.getByText("The CLI is repeating the same output.", {
      exact: true,
    });
    await expect(notice).toBeVisible();
    const label = page
      .locator(`[data-iori-terminal-row="${id}"]`)
      .locator('[data-iori-state="repeated-output"]');
    await expect(
      label.getByRole("img", { name: "Repeated output" }),
    ).toBeVisible();
    await expect(label).toContainClass("text-status-waiting-text");
    await expect(
      page.getByRole("button", { name: /Attention\s+0$/ }),
    ).toBeDisabled();

    await page
      .getByRole("button", { name: "Open conversation", exact: true })
      .click();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      id,
    );
    await expect(notice).toBeHidden();
    await expect(label).toContainClass("text-muted-foreground");
  },
);
