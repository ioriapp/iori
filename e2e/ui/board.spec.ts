import { join } from "node:path";
import type { Page } from "@playwright/test";
import { createTeam, launch, openPath } from "./fixtures/journeys.ts";
import {
  type App,
  expect,
  terminalId,
  test,
  visibleTerminal,
} from "./fixtures/test.ts";

async function actorCommand(
  app: App,
  parentId: string,
  id: string,
  command: string[],
) {
  await app.input(parentId, JSON.stringify({ id, command }) + "\r");
  const output = await app.terminalText(
    parentId,
    new RegExp(`ACTOR_RESULT:${id}:.*\\r?\\n`),
  );
  expect(output).toContain('"ok":true');
}

async function captureBoardScreenshot(page: Page, name: string) {
  const dir = process.env.IORI_BOARD_SCREENSHOT_DIR;
  if (!dir) return;
  await page.screenshot({
    path: join(dir, name),
    animations: "disabled",
  });
}

test(
  "Board上端のPR/CIアイコンはサイドバーと同色で表示され、CIアイコンからCIセクションが開く",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.emulateMedia({ colorScheme: "light" });
    const forge = await app.host.forge({
      log: "##[error]base.txt:1: ci failed on board\n",
    });
    const teamName = "Board CI team";
    await createTeam(app, { name: teamName });
    await app.open(page);
    await openPath(page, forge.repository, app.hostKey);

    const sidebarPr = page
      .locator('[data-slot="sidebar"]')
      .getByRole("button", { name: "Pull request #5 open", exact: true });
    const sidebarCi = page
      .locator('[data-slot="sidebar"]')
      .getByRole("button", { name: "CI failed", exact: true });
    await expect(sidebarPr).toBeVisible();
    await expect(sidebarCi).toBeVisible();

    await launch(page, teamName);
    const parentId = await terminalId(visibleTerminal(page));
    await app.terminalText(parentId, "ACTOR_PROMPT:");
    await actorCommand(app, parentId, "add-active", [
      "plan",
      "add",
      "--title",
      "Keep release notes updated",
    ]);
    await actorCommand(app, parentId, "add-cancelled", [
      "plan",
      "add",
      "--title",
      "Drop legacy script",
    ]);
    await actorCommand(app, parentId, "cancel-legacy", [
      "plan",
      "cancel",
      "2",
      "--reason",
      "Superseded",
    ]);

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page.locator('[data-iori-action="workspace-open-board"]').click();
    const board = page.locator('[data-iori-view="board"]');

    const boardPr = board.getByRole("button", {
      name: "Pull request #5 open",
      exact: true,
    });
    const boardCi = board.getByRole("button", {
      name: "CI failed",
      exact: true,
    });
    await expect(boardPr).toBeVisible();
    await expect(boardCi).toBeVisible();
    // Matches --status-running-text (green) and --status-failed-text (red) in light theme.
    await expect(sidebarPr).toHaveCSS("color", "oklch(0.39 0.125 152)");
    await expect(boardPr).toHaveCSS("color", "oklch(0.39 0.125 152)");
    await expect(sidebarCi).toHaveCSS("color", "oklch(0.45 0.185 24)");
    await expect(boardCi).toHaveCSS("color", "oklch(0.45 0.185 24)");

    // Cancelled task keeps line-through only on the title and aligns inline with normal tasks.
    const normalTask = board
      .locator('[data-iori-plan-task="1"]')
      .getByText("Keep release notes updated", { exact: true });
    const cancelledTitle = board
      .locator('[data-iori-plan-task="2"]')
      .getByText("Drop legacy script", { exact: true });
    const cancelledLine = cancelledTitle.locator("..");
    await expect(
      board.locator('[data-iori-plan-task="1"]').getByText("Task 1", {
        exact: true,
      }),
    ).toBeVisible();
    const cancelled = board.locator('[data-iori-action="board-cancelled"]');
    await expect(cancelled).toContainText("1 Cancelled");
    await expect(cancelled).toHaveAttribute("aria-expanded", "false");
    await expect(board.locator('[data-iori-plan-task="2"]')).toHaveCount(0);
    await cancelled.click();
    await expect(
      board.locator('[data-iori-plan-task="2"]').getByText("Task 2", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(cancelledTitle).toHaveCSS(
      "text-decoration-line",
      "line-through",
    );
    await expect(cancelledLine).toHaveCSS("text-decoration-line", "none");
    await expect(cancelledLine).toContainText("· Superseded");
    const normalBox = (await normalTask.boundingBox())!;
    const cancelledBox = (await cancelledTitle.boundingBox())!;
    expect(Math.abs(cancelledBox.x - normalBox.x)).toBeLessThanOrEqual(1);

    const activityToggle = board.locator('[data-iori-action="board-activity"]');
    await expect(activityToggle).toHaveAttribute("aria-expanded", "false");
    await expect(board.locator("[data-iori-board-activity]")).toHaveCount(0);
    await activityToggle.click();
    const activity = board.locator("[data-iori-board-activity]");
    await expect(activity).toBeVisible();
    await expect(activity).toContainText("Task 2");
    await expect(activity).toContainText("Cancelled");
    await expect(activity).toContainText("Superseded");
    await expect(activity).not.toContainText("Started when delegated");
    await boardPr.scrollIntoViewIfNeeded();

    await captureBoardScreenshot(page, "board-pc-1280-ci-red.png");

    // Clicking CI icon when PR/CI tab is not open opens the CI section (not Create PR).
    await boardCi.click();
    const ciLog = page.locator('[data-iori-view="ci-log"]');
    await expect(ciLog).toBeVisible();
    await expect(ciLog).toContainText("ci failed on board");
    await expect(
      page.getByRole("button", { name: "Create PR", exact: true }),
    ).toHaveCount(0);
  },
);

test(
  "未選択worktreeのサイドバーBoard行を直接開くと1ペイン全幅に4タブが横並びで開く",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.emulateMedia({ colorScheme: "light" });
    const forge = await app.host.forge();
    const team = await createTeam(app, { name: "Direct board team" });
    await app.request("folders.open", { path: forge.repository });
    await app.request("team.launch", {
      teamId: team.id,
      cwd: forge.repository,
      instruction: "Verify direct Board opening from unselected worktree",
    });

    await app.open(page);
    const boardRow = page
      .locator('[data-slot="sidebar"]')
      .getByRole("button", { name: "Board · Direct board team", exact: true });
    await expect(boardRow).toBeVisible();
    await boardRow.click();

    const board = page.locator('[data-iori-view="board"]');
    await expect(board).toBeVisible();
    await expect(page.locator(".dv-groupview")).toHaveCount(1);
    const group = page.locator(".dv-groupview").first();
    for (const tabName of ["Start", "Files", "Git", "Board"]) {
      await expect(
        group.getByRole("tab", { name: tabName, exact: true }),
      ).toBeVisible();
    }
    await expect(
      group.getByRole("tab", { name: "Board", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    const boardBox = (await board.boundingBox())!;
    expect(boardBox.width).toBeGreaterThan(800);

    await captureBoardScreenshot(page, "board-pc-1280-unselected-worktree.png");
  },
);

test.describe("日本語390pxのBoard", () => {
  test.use({ locale: "ja-JP" });

  test(
    "追加バッジが単独落下せず、担当行2段目以降が右端まで全幅を使い、CIアイコンからCIセクションが開く",
    { tag: "@phone" },
    async ({ page, registeredApp: app }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const forge = await app.host.forge({
        log: "##[error]base.txt:1: ci failed on mobile board\n",
      });
      const teamName = "Board JA team";
      await createTeam(app, { name: teamName });
      await app.open(page);

      const host = page.getByRole("listitem").filter({
        has: page.locator(
          `[data-iori-host-key="${app.hostKey}"][aria-expanded]`,
        ),
      });
      await host
        .getByRole("button", { name: "フォルダーを追加", exact: true })
        .click();
      const picker = page.locator('[data-iori-view="folder-picker"]');
      await picker.getByRole("tab", { name: "参照", exact: true }).click();
      const pathInput = picker.getByRole("combobox", {
        name: "フォルダーのパス",
        exact: true,
      });
      await expect(pathInput).toHaveValue(/.+/);
      await pathInput.fill(forge.repository);
      await picker.getByRole("button", { name: /^追加/ }).click();
      await expect(
        page.locator("[data-iori-current-worktree-path]"),
      ).toHaveAttribute("data-iori-current-worktree-path", forge.repository);

      await page
        .getByRole("button", { name: "新しいタブ", exact: true })
        .click();
      await page
        .locator('[data-iori-view="shell-picker"]')
        .getByRole("button", { name: teamName, exact: true })
        .click();
      const parentTerminal = visibleTerminal(page);
      const parentId = await terminalId(parentTerminal);
      await app.terminalText(parentId, "ACTOR_PROMPT:");

      const longJaTitle =
        "本番公開前に全プラットフォームのリリースノートと署名と移行手順を確認する";
      const longAgentTitle =
        "担当行の2段目以降が経過時間とボタンの下まで右端いっぱいに表示されることを確認";
      await actorCommand(app, parentId, "add-ja", [
        "plan",
        "add",
        "--title",
        longJaTitle,
        "--request",
      ]);
      await actorCommand(app, parentId, "del-ja", [
        "delegate",
        "--role",
        "Worker",
        "--difficulty",
        "medium",
        "--title",
        longAgentTitle,
        "--worktree",
        "parent",
        "--plan",
        "1",
        "--body",
        "Check full width layout.",
      ]);

      await page
        .getByRole("navigation", { name: "ワークスペース" })
        .getByRole("button", { name: "Board" })
        .tap();
      const board = page.locator('[data-iori-view="board"]');

      // Verify Added badge is kept together with the trailing characters on the same line.
      const taskItem = board.locator('[data-iori-plan-task="1"]');
      const taskTitle = taskItem.getByText(longJaTitle);
      const addedBadge = taskItem.getByText("追加", { exact: true });
      const badgeWrapper = addedBadge.locator("..");
      await expect(taskTitle).toBeVisible();
      await expect(addedBadge).toBeVisible();
      await expect(badgeWrapper).toHaveCSS("white-space", "nowrap");
      const wrapperBox = (await badgeWrapper.boundingBox())!;
      const badgeBox = (await addedBadge.boundingBox())!;
      expect(wrapperBox.height).toBeLessThanOrEqual(24);
      expect(badgeBox.x).toBeGreaterThan(wrapperBox.x + 8);
      expect(badgeBox.y + badgeBox.height).toBeLessThanOrEqual(
        wrapperBox.y + wrapperBox.height + 2,
      );

      // Verify agent row 2nd line uses full width beneath duration / Terminal / menu buttons.
      const agentRow = board.locator("[data-iori-board-agent]").first();
      const terminalButton = agentRow.locator(
        '[data-iori-action="board-agent-terminal"]',
      );
      const rowTitle = agentRow.getByText(longAgentTitle, { exact: true });
      await expect(terminalButton).toBeVisible();
      await expect(rowTitle).toBeVisible();
      const terminalBox = (await terminalButton.boundingBox())!;
      const rowTitleBox = (await rowTitle.boundingBox())!;
      expect(rowTitleBox.x + rowTitleBox.width).toBeGreaterThan(
        terminalBox.x + terminalBox.width / 2,
      );

      await captureBoardScreenshot(
        page,
        "board-mobile-390-ja-added-and-agent-row.png",
      );

      // Clicking row 2 title still opens Task history.
      await rowTitle.tap();
      const history = page.getByRole("dialog").filter({
        has: page.getByRole("heading", { name: "タスクの履歴", exact: true }),
      });
      await expect(history).toBeVisible();
      await history.getByRole("button", { name: "閉じる", exact: true }).tap();
      await expect(history).toBeHidden();

      // Visit the mobile list so forge status populates, then reopen Board and open CI.
      // (Navigation only calls forge.watch while mobileListVisible is true.)
      await page.getByRole("button", { name: "一覧へ戻る", exact: true }).tap();
      const mobileList = page.locator('[data-iori-view="mobile-list"]');
      await expect(
        mobileList.getByRole("button", { name: "CI失敗", exact: true }),
      ).toBeVisible();
      await mobileList
        .getByRole("button", { name: `Board · ${teamName}`, exact: true })
        .tap();
      const mobileCi = board.getByRole("button", {
        name: "CI失敗",
        exact: true,
      });
      await expect(mobileCi).toBeVisible();
      await mobileCi.tap();
      await expect(
        page.getByRole("tab", { name: "CI", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      await expect(page.getByText("build.yml", { exact: true })).toBeVisible();
      await expect(
        page.getByRole("button", { name: "PRを作成", exact: true }),
      ).toHaveCount(0);
    },
  );

  test(
    "長い役割名が末尾省略され、停止した担当に停止理由が表示され、3段目クリックで履歴が開く",
    { tag: "@phone" },
    async ({ page, registeredApp: app }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const longRole =
        "非常に長い専門領域を担当するプラットフォーム統合検証エンジニア役割名";
      const teamName = "Long role JA team";
      await createTeam(app, {
        name: teamName,
        roles: [{ id: "long-role", name: longRole }],
      });
      await app.open(page);
      const host = page.getByRole("listitem").filter({
        has: page.locator(
          `[data-iori-host-key="${app.hostKey}"][aria-expanded]`,
        ),
      });
      await host
        .getByRole("button", { name: "フォルダーを追加", exact: true })
        .click();
      const picker = page.locator('[data-iori-view="folder-picker"]');
      await picker.getByRole("tab", { name: "参照", exact: true }).click();
      const pathInput = picker.getByRole("combobox", {
        name: "フォルダーのパス",
        exact: true,
      });
      await expect(pathInput).toHaveValue(/.+/);
      await pathInput.fill(app.folder);
      await picker.getByRole("button", { name: /^追加/ }).click();
      await expect(
        page.locator("[data-iori-current-worktree-path]"),
      ).toHaveAttribute("data-iori-current-worktree-path", app.folder);

      await page
        .getByRole("button", { name: "新しいタブ", exact: true })
        .click();
      await page
        .locator('[data-iori-view="shell-picker"]')
        .getByRole("button", { name: teamName, exact: true })
        .click();
      const parentId = await terminalId(visibleTerminal(page));
      await app.terminalText(parentId, "ACTOR_PROMPT:");
      await actorCommand(app, parentId, "add-ja-role", [
        "plan",
        "add",
        "--title",
        "長い役割名と停止理由の検証",
      ]);
      await actorCommand(app, parentId, "del-ja-role", [
        "delegate",
        "--role",
        longRole,
        "--difficulty",
        "medium",
        "--title",
        "停止後の表示と3段目クリックを確認",
        "--worktree",
        "parent",
        "--plan",
        "1",
        "--body",
        "Check truncation and stopped reason.",
      ]);

      await page
        .getByRole("navigation", { name: "ワークスペース" })
        .getByRole("button", { name: "Board" })
        .tap();
      const board = page.locator('[data-iori-view="board"]');
      const agentRow = board.locator("[data-iori-board-agent]").first();
      const roleEl = agentRow.locator("strong").first();
      const terminalButton = agentRow.locator(
        '[data-iori-action="board-agent-terminal"]',
      );
      await expect(roleEl).toBeVisible();
      await expect(terminalButton).toBeVisible();
      const roleBox = (await roleEl.boundingBox())!;
      const terminalBox = (await terminalButton.boundingBox())!;
      expect(roleBox.x + roleBox.width).toBeLessThanOrEqual(terminalBox.x + 1);

      await agentRow.locator('[data-iori-action="board-agent-menu"]').tap();
      await page.getByRole("menuitem", { name: "子を停止" }).tap();
      const stoppedLabel = agentRow.getByText("停止 · ユーザーの操作", {
        exact: true,
      });
      await expect(stoppedLabel).toBeVisible();

      await captureBoardScreenshot(
        page,
        "board-mobile-390-long-role-stopped.png",
      );

      await stoppedLabel.tap();
      const history = page.getByRole("dialog").filter({
        has: page.getByRole("heading", { name: "タスクの履歴", exact: true }),
      });
      await expect(history).toBeVisible();
    },
  );
});
