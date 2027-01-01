import { createTeam, openPath, sidebar } from "./fixtures/journeys.ts";
import type { Locator, Page } from "@playwright/test";
import type { App } from "./fixtures/test.ts";
import { execFileSync } from "node:child_process";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  test,
  expect,
  openFolder,
  sendLine,
  terminalId,
  visibleTerminal,
} from "./fixtures/test.ts";
import { longPress } from "./fixtures/browser.ts";
import { git, repository } from "./support/reading.ts";

type Args = { page: Page; registeredApp: App };

async function createWorktreeWithTeam(page: Page, name: string, team: string) {
  await page.getByRole("button", { name: "New worktree" }).click();
  const dialog = page.getByRole("dialog", { name: "New worktree" });
  await dialog.getByRole("textbox", { name: "Name (optional)" }).fill(name);
  await dialog.locator('[data-iori-field="worktree-launcher"]').click();
  await page.getByRole("option", { name: team, exact: false }).click();
  await dialog
    .getByRole("button", { name: "Create worktree", exact: true })
    .click();
}

async function delegateToWorktree(
  app: App,
  id: string,
  worktree: string,
  title: string,
  repo?: string,
) {
  await app.input(
    id,
    JSON.stringify({
      id: worktree,
      command: [
        "delegate",
        "--role",
        "Worker",
        "--difficulty",
        "medium",
        "--title",
        title,
        "--worktree",
        worktree,
        ...(repo ? ["--repo", repo] : []),
        "--body",
        "Work on the child.",
      ],
    }) + "\r",
  );
  const result = new RegExp(`ACTOR_RESULT:${worktree}:(.*)\\r?\\n`);
  const output = await app.terminalText(id, result);
  expect(JSON.parse(output.match(result)![1])).toMatchObject({ ok: true });
}

async function createWorktreeWithChild(
  page: Page,
  app: App,
  mobile: boolean,
  repo?: string,
) {
  await createTeam(app, { name: "Removal team" });
  await app.open(page);
  await openFolder(page, app, mobile);
  await sidebar(page, mobile);
  await createWorktreeWithTeam(page, "feature", "Removal team");
  const path = `${app.folder}-feature`;
  await expect(
    page.locator("[data-iori-current-worktree-path]"),
  ).toHaveAttribute("data-iori-current-worktree-path", path);
  const id = await terminalId(visibleTerminal(page));
  await app.terminalText(id, "ACTOR_PROMPT:");
  await delegateToWorktree(app, id, "new", "Owned child", repo);
  return { path, id };
}

async function delegateVisibleWorktree(
  page: Page,
  app: App,
  parentId: string,
  sidebar: Locator,
  worktree: string,
  title: string,
  expandBoard: boolean,
) {
  await delegateToWorktree(app, parentId, worktree, title);
  if (expandBoard)
    await page
      .getByRole("button", { name: "Expand Board", exact: true })
      .click();
  const child = sidebar.getByRole("button", {
    name: new RegExp(`${title}.*Worker`),
  });
  await expect(child).toBeVisible();
  await expect(child).toBeEnabled();
}

async function openRemoval(page: Page, path: string, mobile: boolean) {
  const worktree = page.locator(
    `[data-iori-worktree-path=${JSON.stringify(path)}]`,
  );
  if (mobile) await longPress(worktree);
  else await worktree.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete worktree" }).click();
  return page.getByRole("dialog", { name: "Delete worktree?" });
}

function worktreeJourney(mobile: boolean) {
  return async ({ page, registeredApp: app }: Args) => {
    await repository(app.folder);
    const { path, id } = await createWorktreeWithChild(page, app, mobile);
    await app.input(
      id,
      JSON.stringify({ id: "working", hook: "UserPromptSubmit" }) + "\r",
    );
    await app.terminalText(id, "ACTOR_HOOK:working");
    await sidebar(page, mobile);
    await page
      .getByRole("button", { name: "Expand Board", exact: true })
      .click();
    await expect(
      page.locator("[data-iori-child-id]").filter({ hasText: "Owned child" }),
    ).toBeVisible();
    const children = await app.request("teams.children", { cwd: path });
    const child = children.children.find(
      (item) => item.title === "Owned child",
    );
    expect(child).toBeDefined();
    await writeFile(join(child!.cwd!, "child-draft.txt"), "Child change\n");
    await writeFile(join(path, "notes.md"), "# Feature commit\n");
    git(path, "add", "notes.md");
    git(path, "commit", "-m", "Feature commit");
    await writeFile(join(path, "draft.txt"), "Uncommitted change\n");
    await openRemoval(page, path, mobile);
    await expect(page.locator("[data-iori-removal-changes]")).toContainText(
      "Uncommitted changes will be lost",
    );
    await expect(
      page
        .locator(`[data-iori-removal-changed=${JSON.stringify(path)}]`)
        .getByText("draft.txt", { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .locator(`[data-iori-removal-changed=${JSON.stringify(child!.cwd)}]`)
        .getByText("child-draft.txt", { exact: true }),
    ).toBeVisible();
    await expect(page.locator("[data-iori-removal-branches]")).toContainText(
      "feature",
    );
    await expect(page.locator("[data-iori-removal-working]")).toContainText(
      "Owned child",
    );
    await page.locator('[data-iori-action="worktree-removal-confirm"]').click();
    await expect(
      page.locator(`[data-iori-worktree-path=${JSON.stringify(path)}]`),
    ).toHaveCount(0);
  };
}

async function mergedWorktree(folder: string, branch: string) {
  const path = `${folder}-${branch}`;
  git(folder, "worktree", "add", "-b", branch, path);
  const file = `${branch}.txt`;
  await writeFile(join(path, file), "Merged change\n");
  git(path, "add", file);
  git(path, "commit", "-m", "Merged change");
  git(folder, "merge", "--no-ff", branch, "-m", "Merge worktree");
  return path;
}

async function mergedWithDrafts(folder: string) {
  const path = await mergedWorktree(folder, "drafts");
  const local = join(path, ".local");
  await mkdir(local);
  await writeFile(join(local, "a.txt"), "Draft A\n");
  await writeFile(join(local, "b.txt"), "Draft B\n");
  return path;
}

async function openCleanup(page: Page, app: App, mobile = false) {
  await app.open(page);
  await openFolder(page, app, mobile);
  return cleanupDialog(page, mobile);
}

async function cleanupDialog(page: Page, mobile = false) {
  await sidebar(page, mobile);
  const project = page.getByRole("button", { name: "project", exact: true });
  if (mobile) await longPress(project);
  else await project.click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Delete merged worktrees…" })
    .click();
  return page.getByRole("dialog", { name: "Delete merged worktrees?" });
}

function cleanup(mobile: boolean) {
  return async ({ page, registeredApp: app }: Args) => {
    await repository(app.folder);
    const clean = await mergedWorktree(app.folder, "merged");
    const drafts = await mergedWithDrafts(app.folder);
    const dialog = await openCleanup(page, app, mobile);
    await expect(
      dialog.getByRole("checkbox", { name: "merged" }),
    ).toBeChecked();
    const candidate = dialog.getByRole("checkbox", { name: "drafts" });
    await expect(candidate).not.toBeChecked();
    await expect(
      dialog.getByText("Uncommitted changes: 2 files · .local/", {
        exact: true,
      }),
    ).toBeVisible();
    const changes = dialog.locator("[data-iori-removal-changes]");
    await expect(changes).toHaveCount(0);
    await candidate.check();
    await expect(changes).toContainText("Uncommitted changes will be lost");
    await expect(changes.locator("[data-iori-removal-paths]")).toHaveText(
      ".local/",
    );
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    for (const path of [clean, drafts]) {
      await expect(
        page.locator(`[data-iori-worktree-path=${JSON.stringify(path)}]`),
      ).toHaveCount(0);
    }
  };
}

test(
  "リポジトリの「＋」でworktreeの作成画面を開くと最初の指示欄にフォーカスが当たる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.open(page);
    await openFolder(page, app);
    await page.getByRole("button", { name: "New worktree" }).click();
    const dialog = page.getByRole("dialog", { name: "New worktree" });
    await expect(
      dialog.locator('[data-iori-field="worktree-instruction"]'),
    ).toBeFocused();
    await dialog
      .getByRole("textbox", { name: "Name (optional)" })
      .fill("fix/login");
    await expect(dialog).toContainText("fix-login");
  },
);

test(
  "worktreeを作って開き変更を確認して削除する",
  { tag: "@desktop" },
  worktreeJourney(false),
);
test(
  "スマホでworktreeを作って開き変更を確認して削除する",
  { tag: "@phone" },
  worktreeJourney(true),
);

test(
  "委譲先の既存worktreeは残り、子のために作成したworktreeは親の会話を閉じると一覧に表示される",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const existing = `${app.folder}-existing`;
    git(app.folder, "worktree", "add", "-b", "existing", existing);
    await createTeam(app, { name: "Delegation team" });
    await app.open(page);
    await openFolder(page, app);
    await createWorktreeWithTeam(page, "feature", "Delegation team");
    const feature = `${app.folder}-feature`;
    await expect(
      page.locator("[data-iori-current-worktree-path]"),
    ).toHaveAttribute("data-iori-current-worktree-path", feature);
    const parentId = await terminalId(visibleTerminal(page));
    await app.terminalText(parentId, "ACTOR_PROMPT:");

    const sidebar = page.locator('[data-sidebar="sidebar"]');
    const newTitle = "New worktree child";
    for (const [index, [worktree, title]] of [
      ["main", "Main worktree child"],
      ["existing", "Existing worktree child"],
      ["new", newTitle],
    ].entries()) {
      await delegateVisibleWorktree(
        page,
        app,
        parentId,
        sidebar,
        worktree,
        title,
        index === 0,
      );
    }
    const { children } = await app.request("teams.children", { cwd: feature });
    const cwd = children.find((child) => child.title === newTitle)?.cwd;
    expect(cwd).toBeDefined();
    const worktreeRow = (path: string) =>
      sidebar.locator(`[data-iori-worktree-path=${JSON.stringify(path)}]`);
    const created = worktreeRow(cwd!);
    await expect(worktreeRow(app.folder)).toBeVisible();
    await expect(worktreeRow(existing)).toBeVisible();
    await expect(created).toHaveCount(0);

    const parent = sidebar
      .locator("[data-iori-terminal-row]")
      .filter({ hasText: "Delegation team" });
    await parent.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Close terminal" }).click();
    const confirm = page.getByRole("dialog", { name: "Close terminal" });
    await confirm.getByRole("button", { name: "Close terminal" }).click();
    await expect(parent).toHaveCount(0);
    await page.reload();
    await expect(created).toBeVisible();
  },
);

test("取り込み済みのworktreeを片付ける", { tag: "@desktop" }, cleanup(false));

test(
  "一括削除で変更の再確認と別の候補の失敗通知を表示し、削除済みの候補を一覧から外す",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const clean = await mergedWorktree(app.folder, "clean");
    const locked = await mergedWorktree(app.folder, "locked");
    const review = await mergedWorktree(app.folder, "review");
    git(
      app.folder,
      "worktree",
      "lock",
      "--reason",
      "Keep this checkout",
      locked,
    );
    await app.request("workspace.commands.set", {
      path: app.folder,
      removeCommand: `node -e "if(process.cwd().endsWith('-review')) require('fs').writeFileSync('draft.txt','draft')"`,
    });
    const dialog = await openCleanup(page, app);
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    const check = page.getByRole("dialog", { name: "Delete worktree?" });
    await expect(
      check.getByText(/What will be deleted has changed/),
    ).toBeVisible();
    await expect(check.getByText("draft.txt", { exact: true })).toBeVisible();
    await check.getByRole("button", { name: "Cancel" }).click();
    const row = (path: string) =>
      page.locator(`[data-iori-worktree-path=${JSON.stringify(path)}]`);
    await expect(row(clean)).toHaveCount(0);
    await expect(row(review)).toBeVisible();
    await expect(row(locked)).toBeVisible();
    const toast = page.locator('[data-iori-removal-failure="true"]');
    await expect(toast).toContainText("Keep this checkout");
    await expect(toast.getByRole("button", { name: "Retry…" })).toBeVisible();
  },
);

test(
  "実行中のシェルに停止の警告を表示し、一括削除では入力待ちの候補だけを選択する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const busy = await mergedWorktree(app.folder, "busy");
    const idle = await mergedWorktree(app.folder, "idle");
    await app.open(page);
    await openFolder(page, app);
    await app.request("terminal.create", { cwd: idle, shell: "bash" });
    const { terminal } = await app.request("terminal.create", {
      cwd: busy,
      shell: "bash",
    });
    await page.locator(`[data-iori-terminal-row="${terminal.id}"]`).click();
    await sendLine(
      visibleTerminal(page),
      `node -e "console.log('COMMAND_' + 'READY'); process.stdin.resume()"`,
    );
    await app.terminalText(terminal.id, "COMMAND_READY");
    const dialog = await cleanupDialog(page);
    await expect(dialog.getByRole("checkbox", { name: "idle" })).toBeChecked();
    await expect(
      dialog.getByRole("checkbox", { name: "busy" }),
    ).not.toBeChecked();
    await expect(dialog.getByText(/· Running/)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    const single = await openRemoval(page, busy, false);
    await expect(
      single.getByText("Work in progress will be stopped"),
    ).toBeVisible();
    await expect(single.getByText("Running", { exact: true })).toBeVisible();
  },
);

test(
  "スマホで取り込み済みのworktreeを片付ける",
  { tag: "@phone" },
  cleanup(true),
);

test(
  "横向きのスマホで未コミットの変更がある取り込み済みのworktreeを選ぶと警告と削除ボタンが同時に見える",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await mergedWithDrafts(app.folder);
    await page.setViewportSize({ width: 844, height: 390 });
    const dialog = await openCleanup(page, app, true);
    await dialog.getByRole("checkbox", { name: "drafts" }).tap();
    const warning = dialog.getByRole("alert");
    await expect(warning).toContainText("Uncommitted changes will be lost");
    await expect(warning).toBeInViewport({ ratio: 1 });
    await expect(
      dialog.getByRole("button", { name: "Delete", exact: true }),
    ).toBeInViewport({ ratio: 1 });
  },
);

test(
  "取り込み済みのworktreeが未追跡フォルダー付きの1件だけなら初めは未選択で、選択すると削除ボタンが有効になる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await mergedWithDrafts(app.folder);
    const dialog = await openCleanup(page, app);
    const candidate = dialog.getByRole("checkbox", { name: "drafts" });
    const remove = dialog.getByRole("button", { name: "Delete", exact: true });
    await expect(candidate).not.toBeChecked();
    await expect(remove).toBeDisabled();
    await expect(dialog.getByText("Select worktrees to delete.")).toBeVisible();
    await candidate.check();
    await expect(remove).toBeEnabled();
  },
);

test(
  "別のworktreeを開いても「この場所で」に主worktreeのブランチとパスが表示される",
  { tag: ["@desktop", "@phone"] },
  async ({ page, registeredApp: app, isMobile, clientPlatform }) => {
    const mobile = isMobile || clientPlatform === "android";
    await repository(app.folder);
    git(app.folder, "branch", "-m", "trunk");
    git(app.folder, "update-ref", "refs/remotes/origin/main", "HEAD");
    const feature = `${app.folder}-feature`;
    git(app.folder, "worktree", "add", "-b", "feature", feature);
    await app.open(page);
    await openPath(page, feature, app.hostKey, mobile);
    await sidebar(page, mobile);
    await page.getByRole("button", { name: "New worktree" }).click();
    const dialog = page.getByRole("dialog", { name: "New worktree" });
    const here = dialog.getByRole("button", {
      name: "Here (without a worktree)",
      exact: true,
    });
    const location = `${app.hostName} › project › trunk`;
    await expect(here).toHaveAccessibleDescription(`${location} ${app.folder}`);
    const destination = dialog.getByRole("note");
    await expect(destination.getByText(/› trunk$/)).toBeVisible();
    await expect(
      destination.getByTitle(app.folder, { exact: true }),
    ).toBeVisible();
  },
);

test(
  "コミットが0件のリポジトリで新しいworktreeの画面を開くと理由が出て作成できない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const gitPath = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    await symlink(gitPath, join(app.folder, "..", "bin", "git"));
    git(app.folder, "init", "-b", "main");
    await app.open(page);
    await openFolder(page, app, false);
    await page.getByRole("button", { name: "New worktree" }).click();
    const dialog = page.getByRole("dialog", { name: "New worktree" });
    await expect(dialog.getByRole("alert")).toHaveText(
      "Make the first commit, then you can create a worktree.",
    );
    await expect(
      dialog.getByRole("button", { name: "Create worktree", exact: true }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("button", {
        name: "Here (without a worktree)",
        exact: true,
      }),
    ).toBeEnabled();
    await expect(
      dialog.getByRole("button", { name: "Cancel", exact: true }),
    ).toBeEnabled();
  },
);

test(
  "別のリポジトリの同名ブランチを個別に選択し、再確認でも選択を保つ",
  { tag: ["@desktop", "@phone"] },
  async ({ page, registeredApp: app, isMobile, clientPlatform }) => {
    const mobile = isMobile || clientPlatform === "android";
    await repository(app.folder);
    const other = join(app.folder, "..", "other-repo");
    git(app.folder, "clone", app.folder, other);
    git(other, "config", "user.name", "UI Test");
    git(other, "config", "user.email", "ui@localhost");
    const { path } = await createWorktreeWithChild(page, app, mobile, other);
    await sidebar(page, mobile);
    await page
      .getByRole("button", { name: "Expand Board", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: /Owned child.*Worker/ }),
    ).toBeEnabled();
    const { children } = await app.request("teams.children", { cwd: path });
    const child = children.find((item) => item.title === "Owned child")!.cwd!;
    git(child, "branch", "-m", "feature");
    const commit = async (cwd: string, text: string) => {
      await writeFile(join(cwd, "notes.md"), text);
      git(cwd, "commit", "-m", text, "--", "notes.md");
    };
    await commit(path, "Parent change");
    await commit(child, "Child change");
    const dialog = await openRemoval(page, path, mobile);
    const choice = (cwd: string) =>
      dialog.getByRole("checkbox", {
        name: `Also delete the branch · feature · ${basename(cwd)}`,
      });
    await expect(dialog.getByText(`feature · ${basename(path)}`)).toBeVisible();
    await expect(
      dialog.getByText(`feature · ${basename(child)}`),
    ).toBeVisible();
    await choice(child).check();
    await expect(choice(path)).not.toBeChecked();
    await expect(choice(child)).toBeChecked();

    await commit(child, "Another child change");
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "What will be deleted has changed.",
    );
    await expect(choice(path)).not.toBeChecked();
    await expect(choice(child)).toBeChecked();

    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.locator(`[data-iori-worktree-path=${JSON.stringify(path)}]`),
    ).toHaveCount(0);
    expect(git(other, "branch", "--list", "feature")).toBe("");
    expect(git(app.folder, "branch", "--list", "feature")).toContain("feature");
  },
);

test(
  "別リポジトリの子 worktree だけに設定した削除前コマンドを確認できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const other = join(app.folder, "..", "other-repo");
    git(app.folder, "clone", app.folder, other);
    await app.request("workspace.commands.set", {
      path: other,
      removeCommand: "echo child-cleanup",
    });
    const { path } = await createWorktreeWithChild(page, app, false, other);
    await page
      .getByRole("button", { name: "Expand Board", exact: true })
      .click();
    await expect(
      page.locator("[data-iori-child-id]").filter({ hasText: "Owned child" }),
    ).toBeVisible();
    await openRemoval(page, path, false);
    await expect(
      page.getByRole("checkbox", { name: "Run command before removal" }),
    ).toBeChecked();
    await expect(page.locator("[data-iori-removal-command]")).toContainText(
      "echo child-cleanup",
    );
  },
);

async function openCreator(page: Page, app: App, mobile = false) {
  await repository(app.folder);
  await app.open(page);
  await openFolder(page, app, mobile);
  await sidebar(page, mobile);
  const open = page.getByRole("button", { name: "New worktree" });
  await open.click();
  const dialog = page.getByRole("dialog");
  const instruction = dialog.getByRole("textbox", {
    name: "First instruction (optional)",
  });
  return { open, dialog, instruction };
}

async function clickBackdrop(dialog: Locator) {
  const { x, y, height } = (await dialog.boundingBox())!;
  await dialog.page().mouse.click(x / 2, y + height / 2);
}

test(
  "スマホでworktree作成中にブラウザの「戻る」を1回押すと作成画面が閉じて一覧に戻る",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const { open, dialog } = await openCreator(page, app, true);
    await app.faults.hold("worktrees.create");
    const create = dialog.getByRole("button", { name: "Create worktree" });
    await create.tap();
    await expect(create).toHaveAttribute("aria-busy", "true");
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(open).toBeVisible();
    await app.faults.clear();
  },
);

test(
  "worktree作成は未編集なら背景やEscで閉じ、IME変換中のEscでは閉じない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const { open, dialog, instruction } = await openCreator(page, app);
    await expect(instruction).toBeFocused();
    await instruction.dispatchEvent("compositionstart");
    await page.keyboard.press("Escape");
    await expect(instruction).toBeFocused();
    await instruction.dispatchEvent("compositionend");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await open.click();
    await expect(instruction).toBeFocused();
    await clickBackdrop(dialog);
    await expect(dialog).toBeHidden();
  },
);

test(
  "worktree作成の編集後は背景を押しても入力が残り、Escとキャンセルで破棄を確認する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const { open, dialog, instruction } = await openCreator(page, app);
    const confirm = page.getByRole("dialog", { name: "Discard changes?" });
    const draft = "Review the login page";
    await instruction.fill(draft);
    await clickBackdrop(dialog);
    await expect(instruction).toHaveValue(draft);
    await expect(confirm).toBeHidden();
    await page.keyboard.press("Escape");
    await confirm.getByRole("button", { name: "Keep editing" }).click();
    await expect(instruction).toHaveValue(draft);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await confirm.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await open.click();
    await expect(instruction).toHaveValue("");
  },
);

test(
  "worktreeの作成結果が不明なときとCLI起動失敗時は破棄確認なしで閉じ、開き直して同じworktreeで再開できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const { open, dialog } = await openCreator(page, app);
    const name = dialog.getByRole("textbox", { name: "Name (optional)" });
    await name.fill("review");
    await app.faults.dropResponse("worktrees.create");
    await dialog.getByRole("button", { name: "Create worktree" }).click();
    const check = dialog.getByRole("button", { name: "Check creation result" });
    await expect(check).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await open.click();
    await expect(name).toHaveValue("review");
    await app.faults.fail("cli.launch");
    await check.click();
    await expect(dialog.getByRole("alert")).toContainText(
      "Could not start the CLI or team",
    );
    await dialog
      .locator('[data-slot="dialog-footer"]')
      .getByRole("button", { name: "Close" })
      .click();
    await expect(dialog).toHaveCount(0);

    await app.faults.clear();
    await open.click();
    await expect(dialog).toHaveAccessibleName("Worktree created");
    await expect(name).toHaveValue("review");
    await dialog.getByRole("button", { name: "Start", exact: true }).click();
    await expect(
      page.locator("[data-iori-current-worktree-path]"),
    ).toHaveAttribute(
      "data-iori-current-worktree-path",
      app.folder + "-review",
    );
  },
);
