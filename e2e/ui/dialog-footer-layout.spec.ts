import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Locator } from "@playwright/test";
import { longPress } from "./fixtures/browser.ts";
import { createTeam, launch, sidebar } from "./fixtures/journeys.ts";
import {
  expect,
  openFolder,
  sendLine,
  terminalId,
  test,
  visibleTerminal,
} from "./fixtures/test.ts";
import {
  clickFilesAction,
  openReading,
  repository,
} from "./support/reading.ts";

async function checkFooter(dialog: Locator, mobile: boolean, names: string[]) {
  const footer = dialog.locator('[data-slot="dialog-footer"]');
  for (const width of mobile ? [640, 700, 760, 390] : [1440]) {
    await dialog
      .page()
      .setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const name of names) {
      const button = footer.getByRole("button", { name, exact: true });
      await expect(button).toBeInViewport({ ratio: 1 });
      // Check actionability before measuring both boxes at the new viewport size.
      await button.click({ trial: true });
      const frame = (await dialog.boundingBox())!;
      const box = (await button.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(frame.x);
      expect(box.y).toBeGreaterThanOrEqual(frame.y);
      expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
      expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height);
    }
  }
}

function openFileMenu(file: Locator, mobile: boolean) {
  return mobile ? longPress(file) : file.click({ button: "right" });
}

test(
  "ファイル作成と削除のボタンが枠内に収まり押せる",
  { tag: ["@phone", "@desktop", "@web-only"] },
  async ({ page, registeredApp: app, isMobile: mobile }) => {
    await writeFile(join(app.folder, "notes.md"), "# Notes\n");
    await openReading(page, app, mobile, "files");
    await clickFilesAction(page, "New file…");
    const create = page.getByRole("dialog", { name: "New file" });
    await create.getByRole("textbox", { name: "File name" }).fill("draft.md");
    await checkFooter(create, mobile, ["Cancel", "Create"]);
    await create.getByRole("button", { name: "Cancel" }).click();

    const file = page.getByRole("treeitem", { name: "notes.md", exact: true });
    await openFileMenu(file, mobile);
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Delete notes.md?" });
    await expect(dialog).toBeVisible();
    await checkFooter(dialog, mobile, ["Cancel", "Delete"]);
  },
);

test(
  "Git の変更を破棄する確認ボタンが枠内に収まり押せる",
  { tag: ["@phone", "@desktop", "@web-only"] },
  async ({ page, registeredApp: app, isMobile: mobile }) => {
    await repository(app.folder);
    await writeFile(join(app.folder, "notes.md"), "# Updated notes\n");
    await openReading(page, app, mobile, "git");
    await page
      .getByRole("button", { name: "Discard changes", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Discard changes in notes.md?",
    });
    await expect(dialog).toBeVisible();
    await checkFooter(dialog, mobile, ["Cancel", "Discard changes"]);
  },
);

test(
  "実行中の Terminal を閉じる確認ボタンが枠内に収まり押せる",
  { tag: ["@phone", "@desktop", "@web-only"] },
  async ({ page, registeredApp: app, isMobile: mobile }) => {
    await app.open(page);
    await openFolder(page, app, mobile);
    await launch(page, "Bash");
    const terminal = visibleTerminal(page);
    await sendLine(terminal, "bash -c 'echo READY_$$; read line'");
    await app.terminalText(await terminalId(terminal), /READY_\d+/);
    await sidebar(page, mobile);
    await page.getByRole("button", { name: /^Terminal actions / }).click();
    await page.getByRole("menuitem", { name: /^Close terminal/ }).click();
    const dialog = page.getByRole("dialog", { name: /is running/ });
    await expect(dialog).toBeVisible();
    await checkFooter(dialog, mobile, ["Cancel", "Close terminal"]);
  },
);

test(
  "チームの削除確認ボタンが枠内に収まり押せる",
  { tag: ["@phone", "@desktop", "@web-only"] },
  async ({ page, registeredApp: app, isMobile: mobile }) => {
    await createTeam(app, { name: "Review team", makeDefault: false });
    await app.open(page);
    await page
      .getByRole("button", { name: "AI Agents/Teams", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "AI Agents/Teams" })
      .getByRole("button", { name: "Team actions", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Delete team?" });
    await expect(dialog).toBeVisible();
    await checkFooter(dialog, mobile, ["Cancel", "Delete"]);
  },
);

test(
  "引き継ぎと前のセッションの最後の画面のボタンが枠内に収まり押せる",
  { tag: ["@phone", "@desktop", "@web-only"] },
  async ({ page, registeredApp: app, isMobile: mobile }) => {
    const team = "Handoff team";
    await createTeam(app, { name: team });
    await app.open(page);
    await openFolder(page, app, mobile);
    await launch(page, team);
    await app.terminalText(
      await terminalId(visibleTerminal(page)),
      "ACTOR_PROMPT:",
    );
    await sidebar(page, mobile);
    const actions = page.getByRole("button", { name: /^Terminal actions / });
    await actions.click();
    await page
      .getByRole("menuitem", { name: "Hand off to a new session…" })
      .click();
    const handoff = page.getByRole("dialog", {
      name: "Hand off the orchestrator’s work to a new session?",
    });
    await expect(handoff).toBeVisible();
    await checkFooter(handoff, mobile, ["Cancel", "Stop and hand off"]);
    await handoff.getByRole("button", { name: "Stop and hand off" }).click();
    await expect(handoff).toBeHidden();
    await actions.click();
    await page
      .getByRole("menuitem", {
        name: "Open the previous session’s final screen",
      })
      .click();
    const previous = page.getByRole("dialog", {
      name: "Previous session’s final screen · Read-only",
    });
    await expect(previous).toBeVisible();
    await checkFooter(previous, mobile, ["Close"]);
  },
);
