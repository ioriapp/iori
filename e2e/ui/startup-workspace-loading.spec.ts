import { mkdir } from "node:fs/promises";
import { basename } from "node:path";
import type { Page } from "@playwright/test";
import { type App, test, expect, visibleTerminal } from "./fixtures/test.ts";
import { createTeam, launch, openPath } from "./fixtures/journeys.ts";

const phone = { tag: ["@phone", "@web-only"] };
const desktop = { tag: ["@desktop", "@web-only"] };
const mobileList = (page: Page) =>
  page.locator('[data-iori-view="mobile-list"]');
const row = (page: Page, app: App) =>
  mobileList(page).getByRole("button", {
    name: basename(app.folder),
    exact: true,
  });

async function loadList(page: Page, app: App) {
  await app.request("folders.open", { path: app.folder });
  await app.open(page);
  await expect(row(page, app)).toBeVisible();
}

async function addOtherFolder(app: App) {
  const other = app.folder + "-other";
  await mkdir(other);
  await app.request("folders.open", { path: other });
  return basename(other);
}

test(
  "初回接続の保留中は進行を表示し、0件確定後にフォルダーの追加を案内する",
  phone,
  async ({ page, registeredApp: app }) => {
    // The first event snapshot can include the entire history.
    await app.faults.holdNative("native_connect");
    await page.clock.install();
    await app.open(page);
    const list = mobileList(page);
    const loading = list.getByRole("status").filter({ hasText: "Connecting" });
    const add = list.getByRole("button", { name: "Add folder…", exact: true });
    await expect(list).toBeVisible();
    await page.clock.fastForward(400);
    await expect(loading).toBeVisible();
    await expect(list.getByRole("img", { name: "Disconnected" })).toBeHidden();
    await expect(add).toBeHidden();
    await app.faults.clear();
    await expect(add).toBeVisible();
    await expect(loading).toBeHidden();
    await expect(
      list.getByText("No workspaces are open on this Host."),
    ).toBeHidden();
  },
);

test(
  "前回の一覧から選んだ行を接続後に確認して開き、切断中も確認済みの画面を開く",
  phone,
  async ({ page, registeredApp: app }) => {
    await loadList(page, app);
    await app.faults.holdNative("native_connect");
    await page.reload();
    await row(page, app).tap();
    await expect(
      mobileList(page).getByText(`Checking ${basename(app.folder)}`),
    ).toBeVisible();
    await app.faults.clear();
    const files = page
      .getByRole("navigation", { name: "Workspace" })
      .getByRole("button", { name: "Files", exact: true });
    await files.tap();
    await expect(page.getByRole("tree", { name: "Files" })).toBeVisible();
    await page.getByRole("button", { name: "Back to list", exact: true }).tap();
    await app.setOffline(true);
    await expect(
      mobileList(page).getByRole("img", { name: "Disconnected" }),
    ).toBeVisible();
    await row(page, app).tap();
    await expect(
      page.getByRole("navigation", { name: "Workspace" }),
    ).toBeVisible();
    await expect(files).toHaveAttribute("aria-current", "page");
  },
);

test(
  "前回の一覧で選んだ行が削除済みなら別の項目へ移動しない",
  phone,
  async ({ page, registeredApp: app }) => {
    await loadList(page, app);
    await app.faults.holdNative("native_connect");
    await page.reload();
    await expect(row(page, app)).toBeVisible();
    await app.request("folders.sidebar.remove", { path: app.folder });
    const other = await addOtherFolder(app);
    await row(page, app).tap();
    await expect(
      mobileList(page).getByText(`Checking ${basename(app.folder)}`),
    ).toBeVisible();
    await app.faults.clear();
    await expect(
      page.getByText(`${basename(app.folder)} is no longer in the list.`),
    ).toBeVisible();
    await expect(
      mobileList(page).getByRole("button", { name: other, exact: true }),
    ).toBeVisible();
    await expect(row(page, app)).toBeHidden();
  },
);

test(
  "行の確認に失敗したときは行名と再試行を表示し、一覧の再試行でその行を開かない",
  phone,
  async ({ page, registeredApp: app }) => {
    // Keep the second Host selected while the first Host's history fails.
    await app.registerHost(await app.addHost());
    await loadList(page, app);
    await app.faults.fail("folders.history");
    const other = await addOtherFolder(app);
    const list = mobileList(page);
    const failure = list
      .getByRole("alert")
      .filter({ hasText: "Could not load workspaces." });
    const rowFailure = list
      .getByRole("alert")
      .filter({ hasText: `${basename(app.folder)} · Failed` });
    await expect(failure).toBeVisible();
    await row(page, app).tap();
    await expect(
      rowFailure.getByRole("button", { name: "Retry" }),
    ).toBeVisible();
    await app.faults.clear();
    await failure.getByRole("button", { name: "Retry" }).tap();
    await expect(
      list.getByRole("button", { name: other, exact: true }),
    ).toBeVisible();
    await expect(failure).toBeHidden();
    await expect(rowFailure).toBeHidden();
  },
);

test(
  "前回の行をオフラインで確認できなければ再試行でその行を開く",
  phone,
  async ({ page, registeredApp: app }) => {
    await loadList(page, app);
    await app.setOffline(true);
    await page.reload();
    await row(page, app).tap();
    const alert = mobileList(page)
      .getByRole("alert")
      .filter({ hasText: `${basename(app.folder)} · Failed` });
    const retry = alert.getByRole("button", { name: "Retry" });
    await expect(retry).toBeVisible();
    await app.faults.holdNative("native_connect");
    await app.setOffline(false);
    await retry.tap();
    await expect(
      mobileList(page).getByText(`Checking ${basename(app.folder)}`),
    ).toBeVisible();
    await app.faults.clear();
    await expect(
      page.getByRole("navigation", { name: "Workspace" }),
    ).toBeVisible();
  },
);

test(
  "初回からオフラインのHostでは1分後も前回の内容の案内を出さない",
  phone,
  async ({ page, registeredApp: app }) => {
    await app.setOffline(true);
    await page.clock.install();
    await app.open(page);
    const reconnect = mobileList(page).getByRole("button", {
      name: "Reconnect",
      exact: true,
    });
    await expect(reconnect).toBeVisible();
    await page.clock.fastForward(61_000);
    await expect(reconnect).toBeVisible();
    await expect(page.getByText(/Showing content from/)).toBeHidden();
  },
);

test(
  "選択中のHostの登録解除をサイドバーだけで案内し、再登録のキャンセル後も別のHostを使える",
  desktop,
  async ({ page, registeredApp: app }) => {
    const second = await app.addHost();
    await app.registerHost(second);
    await app.open(page);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Bash");
    await expect(visibleTerminal(page)).toBeVisible();
    const { devices } = await app.request("devices.list", {});
    const device = devices.find(({ name }) => name === "UI test")!;
    await app.request("devices.revoke", { publicKey: device.publicKey });
    const again = page.getByRole("button", { name: "Register again" });
    const host = page.getByRole("listitem").filter({
      has: page.locator(`[data-iori-host-key="${app.hostKey}"][aria-expanded]`),
    });
    await expect(host.getByRole("alert")).toContainText("registration with");
    await expect(again).toHaveCount(1);
    await again.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await openPath(page, second.folder, second.hostKey);
    await launch(page, "Bash");
    await expect(visibleTerminal(page)).toBeVisible();
  },
);

test(
  "長い日本語の目標が20件ある一覧をスクロールし、Boardから元の行へ戻れる",
  phone,
  async ({ page, registeredApp: app }) => {
    await app.request("folders.open", { path: app.folder });
    const { id: teamId } = await createTeam(app, { name: "Release team" });
    const goals = Array.from(
      { length: 20 },
      (_, i) =>
        "公開前にインストール手順を読み直し、前回の安定版から設定や作業の履歴を引き継いで更新できることを各環境で確認し、問題があれば再現手順と一緒に報告してください。対象端末" +
        (i + 1),
    );
    const parents = [];
    for (const goal of goals) {
      const { terminal } = await app.request("team.launch", {
        cwd: app.folder,
        teamId,
      });
      parents.push({ goal, terminal });
    }
    for (const { goal, terminal } of parents) {
      const commands = [
        ["plan", "goal", "--body", goal],
        ["plan", "add", "--title", "更新を確認"],
      ];
      await app.input(
        terminal.id,
        commands
          .map((command, id) => JSON.stringify({ id, command }) + "\r")
          .join(""),
      );
    }
    await app.open(page);
    const list = mobileList(page);
    await expect(
      list.getByRole("button", { name: /^Board · 公開前/ }),
    ).toHaveCount(goals.length);
    await expect(list.getByTitle(goals[0], { exact: true })).toHaveText(
      /^公開前.*….*端末1$/,
    );
    const goal = goals[goals.length - 1];
    const title = list.getByTitle(goal, { exact: true });
    const board = list.getByRole("button", { name: "Board · " + goal });
    await board.scrollIntoViewIfNeeded();
    await expect(title).toBeInViewport();
    await expect(title).toHaveText(/^公開前.*….*端末20$/);
    await board.tap();
    await expect(
      page
        .locator('[data-iori-view="board"] header')
        .getByText(goal, { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back to list", exact: true }).tap();
    await expect(title).toBeInViewport();
    await expect(title).toHaveText(/^公開前.*….*端末20$/);
  },
);
