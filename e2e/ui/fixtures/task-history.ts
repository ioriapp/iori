import type { Page } from "@playwright/test";
import { join } from "node:path";
import { createTeam, launch } from "./journeys.ts";
import { type App, openFolder, terminalId, visibleTerminal } from "./test.ts";

export function taskHistory(page: Page) {
  return page.getByRole("dialog").filter({
    has: page.getByRole("heading", { name: "Task history", exact: true }),
  });
}

export async function prepareReview(
  page: Page,
  app: App,
  instructions: string,
  mobile = false,
) {
  await createTeam(app, { name: "Review team" });
  await app.open(page);
  await openFolder(page, app, mobile);
  await app.files({
    "review.md": instructions,
    "changes.md": "# Release notes\n\nUpdates are signed.",
  });
  return async ({ attachScreenshot = false } = {}) => {
    await launch(page, "Review team");
    const parent = await terminalId(visibleTerminal(page));
    await app.terminalText(parent, "ACTOR_PROMPT:");
    const command = [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Review release",
      "--worktree",
      "parent",
      "--file",
      "review.md",
      "--attach",
      "changes.md",
    ];
    if (attachScreenshot) {
      await page.screenshot({ path: join(app.folder, "review.png") });
      command.push("--attach", "review.png");
    }
    await app.input(parent, JSON.stringify({ id: "delegate", command }) + "\r");
    await app.terminalText(parent, /ACTOR_RESULT:delegate:.*"ok":true/);
    return parent;
  };
}
