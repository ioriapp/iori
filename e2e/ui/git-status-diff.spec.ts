import type { Locator, Page } from "@playwright/test";
import type { App } from "./fixtures/test.ts";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect, visibleTerminal, sendLine } from "./fixtures/test.ts";
import { longPress } from "./fixtures/browser.ts";
import { git, openReading, repository } from "./support/reading.ts";

type Args = { page: Page; registeredApp: App };

async function gitRemoteActions(page: Page) {
  const bar = page.locator('[data-iori-part="git-remote-bar"]');
  const button = (name: string) =>
    bar.getByRole("button", { name, exact: true });
  const more = button("More actions");
  // A closing menu still hides the toolbar buttons from assistive technology.
  await expect(more.or(button("fetch"))).toBeVisible();
  if (await more.count()) {
    await more.click();
    return (name: string) => page.getByRole("menuitem", { name });
  }
  return button;
}

function change(page: Page, path: string) {
  return page.locator(
    `[data-iori-action="git-change-select"][data-path="${path}"]`,
  );
}

function diffFile(page: Page, path: string, area?: "staged" | "unstaged") {
  return page.locator(
    `[data-iori-part="git-diff-file"][data-path="${path}"]${area ? `[data-area="${area}"]` : ""}`,
  );
}

async function addComment(file: Locator, body: string) {
  const add = file
    .locator('[data-iori-action="diff-add-comment"][data-side="new"]')
    .first();
  await add.hover();
  await add.click();
  await file.locator('[data-iori-field="diff-comment-input"]').fill(body);
  await file.locator('[data-iori-action="diff-comment-save"]').click();
  await expect(
    file.locator('[data-iori-part="diff-comment-card"]'),
  ).toContainText(body);
}

function gitJourney(mobile: boolean) {
  return async ({ page, registeredApp: app }: Args) => {
    await repository(app.folder);
    await writeFile(join(app.folder, "notes.md"), "# Changed notes\n");
    await writeFile(
      join(app.folder, "image.png"),
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC",
        "base64",
      ),
    );
    await openReading(page, app, mobile, "git");
    const image = change(page, "image.png");
    const notes = change(page, "notes.md");
    const stream = page.locator('[data-iori-scroll="git-diff"]');
    await expect(notes.getByRole("img", { name: "Modified" })).toBeVisible();
    if (mobile) {
      await expect(stream).toBeHidden();
      await image.tap();
      await expect(notes).toBeHidden();
    } else {
      await expect(image).toHaveAttribute("aria-current", "true");
    }
    await expect(
      stream.getByRole("img", { name: "Before image.png" }),
    ).toBeInViewport();
    await expect(
      stream.getByRole("img", { name: "After image.png" }),
    ).toBeInViewport();
    const text = diffFile(page, "notes.md").getByText(/Changed notes/);
    await text.scrollIntoViewIfNeeded();
    await expect(text).toBeInViewport();
    if (mobile) {
      await page.getByRole("button", { name: "Back to changes" }).tap();
      await notes.tap();
      await expect(text).toBeInViewport();
      await app.back(page);
    }
    await page.getByRole("tab", { name: "History" }).click();
    const commit = page.getByRole("button", { name: /Initial notes/ });
    await commit.click();
    await expect(
      stream.locator('[data-iori-part="commit-header"]'),
    ).toContainText("Initial notes");
    await expect(
      stream.locator('[data-iori-part="commit-detail"]'),
    ).toContainText("UI Test");
    const toggle = stream.getByRole("button", { name: "Changed files 2" });
    const entry = stream.locator(
      '[data-iori-action="git-commit-file-select"][data-path="notes.md"]',
    );
    await expect(entry).toBeVisible();
    await toggle.click();
    await expect(entry).toBeHidden();
    await toggle.click();
    await expect(
      diffFile(page, "image.png").getByRole("img", { name: "After image.png" }),
    ).toBeVisible();
    const initial = diffFile(page, "notes.md").getByText(/Initial notes/);
    await expect(initial).toBeVisible();
    await page.getByRole("button", { name: "Collapse all" }).click();
    await expect(initial).toBeHidden();
    await entry.click();
    await expect(initial).toBeInViewport();
    await expect(diffFile(page, "notes.md")).toHaveAttribute(
      "aria-current",
      "true",
    );
    if (mobile) {
      await page.getByRole("button", { name: "Back to history" }).tap();
      await expect(commit).toBeVisible();
    }
  };
}

test(
  "Gitの状態、差分、画像の差分、履歴を見る",
  { tag: "@desktop" },
  gitJourney(false),
);
test(
  "スマホでGitの状態、差分、画像の差分、履歴を見る",
  { tag: "@phone" },
  gitJourney(true),
);

test(
  "Gitで現在のブランチが既定なら比較元を自分で選べる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    git(app.folder, "branch", "feature");
    await openReading(page, app, false, "git");
    await page.locator('[data-iori-action="git-scope-branch"]').click();
    const base = page.locator('[data-iori-field="git-base-branch"]');
    await expect(base).toHaveText("Select a branch");
    await base.click();
    await page.getByRole("option", { name: "feature" }).click();
    await expect(base).toHaveText("feature");
  },
);

test(
  "別のworktreeを表示中のGitからCLIを起動すると表示先だけに開始画面が開く",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    const feature = app.folder + "-feature";
    git(app.folder, "worktree", "add", "-b", "feature", feature);
    await app.files({ "a.txt": "Review this\n" });
    await openReading(page, app, false, "git");
    const selectFeature = page.getByRole("button", {
      name: "feature",
      exact: true,
    });
    await selectFeature.click();
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    const start = page.locator('[data-iori-view="workspace-start"]');
    await start.getByRole("button", { name: "Git", exact: true }).click();
    await page.locator('[data-iori-field="git-worktree"]').click();
    await page.locator(`[data-iori-worktree-choice="${app.folder}"]`).click();
    await addComment(diffFile(page, "a.txt"), "Review");
    await page.getByRole("button", { name: "Send comments to Agent" }).click();
    await page.getByRole("button", { name: "Launch CLI" }).click();
    const current = page.locator("[data-iori-current-worktree-path]");
    await expect(current).toHaveAttribute(
      "data-iori-current-worktree-path",
      app.folder,
    );
    await expect(start).toBeVisible();
    await selectFeature.click();
    await expect(current).toHaveAttribute(
      "data-iori-current-worktree-path",
      feature,
    );
    await expect(diffFile(page, "a.txt")).toContainText("Review");
    await expect(page.locator('[data-iori-tab-kind="start"]')).toHaveCount(0);
  },
);

test(
  "Gitでブランチ全体差分・ツリー表示・確認済み・構文色分け・並べて表示・行コメント・Filesで開くを使える",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    git(app.folder, "checkout", "-b", "feature");
    await mkdir(join(app.folder, "src"));
    await writeFile(
      join(app.folder, "src", "app.ts"),
      "export const answer: number = 42;\nexport function greet(name: string) {\n  return name;\n}\n",
    );
    git(app.folder, "add", "src/app.ts");
    git(app.folder, "commit", "-m", "Add app.ts");
    await writeFile(join(app.folder, "notes.md"), "# Feature branch notes\n");

    await openReading(page, app, false, "git");
    await page.locator('[data-iori-action="git-scope-branch"]').click();
    await expect(change(page, "src/app.ts")).toBeVisible();
    await expect(change(page, "notes.md")).toBeVisible();

    await page.locator('[data-iori-action="git-changes-layout"]').click();
    const folder = page.locator('[data-iori-action="git-tree-folder"]', {
      hasText: "src",
    });
    await expect(folder).toBeVisible();
    await folder.press("Enter");
    await expect(folder).toHaveAttribute("aria-expanded", "false");
    await expect(change(page, "src/app.ts")).toHaveCount(0);
    await expect(folder).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(change(page, "src/app.ts")).toBeInViewport();
    await expect(folder).toBeFocused();
    await change(page, "src/app.ts").click();
    const file = diffFile(page, "src/app.ts");
    await expect(file).toContainText("answer");
    await expect(file.locator("[data-syntax]").first()).toBeVisible();

    const viewed = file.getByRole("button", { name: "Viewed" });
    await viewed.click();
    await expect(viewed).toHaveAttribute("aria-pressed", "true");
    await expect(file).not.toContainText("answer");
    await expect(
      page.locator('[data-iori-part="git-viewed-count"]'),
    ).toHaveText("Viewed 1/2");
    await viewed.click();
    await expect(file).toContainText("answer");

    await page.getByRole("button", { name: "Side by side" }).click();
    const splitDiff = file.locator('[data-iori-scroll="git-diff-split"]');
    await expect(splitDiff).toContainText("answer");
    await addComment(file, "Rename answer to result");
    await expect(
      page.locator('[data-iori-part="diff-comments-bar"]'),
    ).toBeVisible();

    await file.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Open in Files" }).click();
    await expect(page.locator('[data-iori-view="files"]')).toBeVisible();
    await expect(page.locator('[data-iori-tab="src/app.ts"]')).toBeVisible();
  },
);

test(
  "24ファイルの差分で画面外の検索結果を前後に移動しても一致箇所が見える",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files(
      Object.fromEntries(
        Array.from({ length: 24 }, (_, i) => [
          `file-${String(i).padStart(2, "0")}.txt`,
          "context\n".repeat(100) +
            (i === 4 || i === 23 ? "needle\n" : "end\n"),
        ]),
      ),
    );
    git(app.folder, "add", ".");
    await openReading(page, app, false, "git");
    const find = page.getByRole("textbox", { name: "Find", exact: true });
    const bar = page.getByRole("search").filter({ has: find });
    const checkMatches = async (selector: string) => {
      await page.getByRole("button", { name: "Find in diff" }).click();
      await find.fill("needle");
      const expectHit = async (number: number, path: string) => {
        await expect(bar).toContainText(`${number}/2`);
        const hit = diffFile(page, path)
          .locator(selector)
          .locator('[data-iori-part="search-current"]');
        await expect(hit).toHaveText("needle");
        await expect(hit).toBeInViewport();
      };
      await expectHit(1, "file-04.txt");
      await find.press("Enter");
      await expectHit(2, "file-23.txt");
      await find.press("Shift+Enter");
      await expectHit(1, "file-04.txt");
      await find.press("Escape");
    };
    await checkMatches('[data-iori-scroll="git-diff-body"]');
    await page.getByRole("button", { name: "Side by side" }).click();
    await checkMatches('[data-iori-scroll="git-diff-split"]');
  },
);

test(
  "差分検索は閉じたファイルの変更を反映し、再検索で現在の一致を保持する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({ "a.txt": "before\n", "b.txt": "needle\nneedle\n" });
    await openReading(page, app, false, "git");
    const first = diffFile(page, "a.txt");
    await expect(first).toContainText("before");
    await first.locator('[data-iori-action="git-diff-toggle"]').click();
    await page.getByRole("button", { name: "Find in diff" }).click();
    const find = page.getByRole("textbox", { name: "Find", exact: true });
    const bar = page.getByRole("search").filter({ has: find });
    await find.fill("needle");
    await expect(bar).toContainText("1/2");
    await find.press("Enter");
    await expect(bar).toContainText("2/2");
    await app.files({ "a.txt": "needle\n" });
    await expect(bar).toContainText("3/3");
    await find.press("Enter");
    await expect(first.locator('[data-iori-part="search-current"]')).toHaveText(
      "needle",
    );
  },
);

test(
  "差分検索で一部のファイルを読み込めないときも一致件数と再試行を表示する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({
      "a.txt": "needle\n",
      "b.txt": "context\n".repeat(500) + "needle\n",
    });
    git(app.folder, "add", ".");
    await openReading(page, app, false, "git");
    await expect(diffFile(page, "a.txt")).toContainText("needle");
    await expect(
      diffFile(page, "b.txt").getByRole("button", { name: "Show diff" }),
    ).toBeVisible();
    await app.faults.fail("git.diffOpen");
    await page.getByRole("button", { name: "Find in diff" }).click();
    const find = page.getByRole("textbox", { name: "Find", exact: true });
    const bar = page.getByRole("search").filter({ has: find });
    await find.fill("needle");
    await expect(bar).toContainText("1/1");
    const failure = page.getByRole("alert").filter({ hasText: "b.txt" });
    await expect(failure).toBeVisible();
    await app.faults.clear();
    await failure.getByRole("button", { name: "Retry" }).click();
    await expect(bar).toContainText("1/2");
    await expect(failure).toHaveCount(0);
  },
);

test(
  "折り返さない差分で右端の一致が1件でもスクロール後に再移動できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({
      "wide.txt": "context\n".repeat(120) + "x".repeat(300) + "needle\n",
    });
    await openReading(page, app, false, "git");
    await expect(
      page.getByRole("button", { name: "Wrap lines" }),
    ).toHaveAttribute("aria-pressed", "false");
    const find = page.getByRole("textbox", { name: "Find", exact: true });
    const hit = diffFile(page, "wide.txt").locator(
      '[data-iori-part="search-current"]',
    );
    const check = async () => {
      await page.getByRole("button", { name: "Find in diff" }).click();
      await find.fill("needle");
      await expect(hit).toBeInViewport();
      await hit.hover();
      await page.mouse.wheel(0, -2400);
      await expect(hit).not.toBeInViewport();
      await find.press("Enter");
      await expect(hit).toBeInViewport();
      await find.press("Escape");
    };
    await check();
    await page.getByRole("button", { name: "Side by side" }).click();
    await check();
  },
);

test(
  "Gitの変更と未追跡で同名のフォルダーを別々に開閉できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await mkdir(join(app.folder, "src"));
    await app.files({ "src/one.ts": "before\n" });
    git(app.folder, "add", "src/one.ts");
    git(app.folder, "commit", "-m", "Add one");
    await app.files({ "src/one.ts": "after\n", "src/two.ts": "new\n" });
    await openReading(page, app, false, "git");
    await page.locator('[data-iori-action="git-changes-layout"]').click();
    const folders = page.locator('[data-iori-action="git-tree-folder"]', {
      hasText: "src",
    });
    await expect(folders).toHaveCount(2);
    await folders.first().click();
    await expect(change(page, "src/one.ts")).toHaveCount(0);
    await expect(change(page, "src/two.ts")).toBeVisible();
    await expect(folders.last()).toHaveAttribute("aria-expanded", "true");
  },
);

test(
  "作業ツリーのツリー表示・絞り込み・確認済みが動作し、無関係なファイル変更で確認済みが外れない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await mkdir(join(app.folder, "src"));
    await writeFile(join(app.folder, "src", "one.ts"), "export const a = 1;\n");
    await writeFile(join(app.folder, "notes.md"), "# Updated notes\n");

    await openReading(page, app, false, "git");
    const viewedToggle = page.locator(
      '[data-iori-action="git-toggle-viewed"][data-path="notes.md"]',
    );
    await expect(diffFile(page, "notes.md")).toContainText("Updated notes");
    await page.getByRole("button", { name: "Find in diff" }).click();
    const find = page.getByRole("textbox", { name: "Find", exact: true });
    await find.fill("e");
    const bar = page.getByRole("search").filter({ has: find });
    await expect(bar).toContainText(/1\/[2-9]/u);
    await find.press("Enter");
    await expect(bar).toContainText(/2\/[2-9]/u);
    await find.fill("export");
    await expect(bar).toContainText("1/1");
    await expect(
      diffFile(page, "src/one.ts").locator('[data-iori-part="search-current"]'),
    ).toHaveText("export");
    await find.press("Escape");
    await expect(page.locator('[data-iori-part="search-current"]')).toHaveCount(
      0,
    );
    await viewedToggle.click();
    await expect(viewedToggle).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.locator('[data-iori-part="git-viewed-count"]'),
    ).toHaveText("Viewed 1/2");

    await page.locator('[data-iori-action="git-changes-layout"]').click();
    await expect(
      page.locator('[data-iori-action="git-tree-folder"]', { hasText: "src" }),
    ).toBeVisible();
    await expect(change(page, "src/one.ts")).toBeVisible();

    await page.locator('[data-iori-field="git-changes-filter"]').fill("notes");
    await expect(change(page, "notes.md")).toBeVisible();
    await expect(change(page, "src/one.ts")).toHaveCount(0);
    await page.locator('[data-iori-field="git-changes-filter"]').fill("");

    await app.files({ "src/one.ts": "export const a = 2;\n" });
    await expect(diffFile(page, "src/one.ts")).toContainText(
      "export const a = 2;",
    );
    await expect(viewedToggle).toHaveAttribute("aria-pressed", "true");

    await app.files({ "notes.md": "# Changed again\nline 2\n" });
    await expect(viewedToggle).toHaveAttribute("aria-pressed", "false");
  },
);

test(
  "Gitの一括ステージは絞り込み中に表示されたファイルだけを対象にし、絞り込みを解除すると全件を操作できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({ "old.md": "obsolete\n" });
    git(app.folder, "add", "old.md");
    git(app.folder, "commit", "-m", "Add old notes");
    await app.files({ "notes.md": "# Updated notes\n", "draft.md": "draft\n" });
    await rm(join(app.folder, "old.md"));
    await rm(join(app.folder, "image.png"));
    await openReading(page, app, false, "git");

    const filter = page.getByRole("textbox", { name: "Filter files…" });
    const notes = change(page, "notes.md");
    const draft = change(page, "draft.md");
    const old = change(page, "old.md");
    const image = change(page, "image.png");
    const stageAll = page.locator('[data-iori-action="git-stage-all"]');
    await expect(image.getByRole("img", { name: "Deleted" })).toBeVisible();
    await filter.fill(".md");
    await expect(image).toBeHidden();
    await stageAll.click();
    await expect(notes).toHaveAttribute("data-area", "staged");
    await expect(draft).toHaveAttribute("data-area", "staged");
    await expect(old).toHaveAttribute("data-area", "staged");
    await expect(stageAll).toBeHidden();
    await filter.clear();
    await expect(image).toHaveAttribute("data-area", "unstaged");

    await page
      .getByRole("button", { name: "Unstage all changes in the repository" })
      .click();
    await expect(notes).toHaveAttribute("data-area", "unstaged");
    await expect(draft).toHaveAttribute("data-area", "untracked");
    await expect(old).toHaveAttribute("data-area", "unstaged");
    await page
      .locator('[data-iori-action="git-stage-all"][data-area="unstaged"]')
      .click();
    await expect(notes).toHaveAttribute("data-area", "staged");
    await expect(draft).toHaveAttribute("data-area", "staged");
    await expect(old).toHaveAttribute("data-area", "staged");
    await expect(image).toHaveAttribute("data-area", "staged");
  },
);

test(
  "Gitのツリー表示で変更前の名前にも一致するファイルだけを一括でステージ解除する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    git(app.folder, "mv", "image.png", "banner.png");
    await app.files({
      "notes.md": "# Updated notes\n",
      "image.txt": "caption\n",
    });
    git(app.folder, "add", "notes.md", "image.txt");
    await openReading(page, app, false, "git");

    await page.locator('[data-iori-action="git-changes-layout"]').click();
    const filter = page.getByRole("textbox", { name: "Filter files…" });
    const notes = change(page, "notes.md");
    const banner = change(page, "banner.png");
    const unstageAll = page.locator('[data-iori-action="git-unstage-all"]');
    await expect(notes).toHaveAttribute("data-area", "staged");
    await filter.fill("IMAGE");
    await expect(notes).toBeHidden();
    await expect(banner.getByRole("img", { name: "Renamed" })).toBeVisible();
    await unstageAll.click();
    await expect(change(page, "image.png")).toHaveAttribute(
      "data-area",
      "unstaged",
    );
    await expect(change(page, "image.txt")).toHaveAttribute(
      "data-area",
      "untracked",
    );
    await expect(unstageAll).toBeHidden();
    await filter.clear();
    await expect(banner).toHaveAttribute("data-area", "untracked");
    await expect(notes).toHaveAttribute("data-area", "staged");
  },
);

test(
  "Gitでstage・unstage・hunk操作・変更の破棄・commit・fetch/pull/pushを行える",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const tempBase = await mkdtemp(join(tmpdir(), "iori-git-write-"));
    const remoteDir = join(tempBase, "remote.git");
    const peerDir = join(tempBase, "peer");
    try {
      await mkdir(remoteDir);
      git(remoteDir, "init", "--bare", "--initial-branch=main");

      await repository(app.folder);
      const baseLines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
      await writeFile(
        join(app.folder, "multi.txt"),
        `${baseLines.join("\n")}\n`,
      );
      git(app.folder, "add", "multi.txt");
      git(app.folder, "commit", "-m", "Add multi.txt");
      git(app.folder, "remote", "add", "origin", remoteDir);

      const editedLines = [...baseLines];
      editedLines[0] = "line 1 changed";
      editedLines[19] = "line 20 changed";
      await writeFile(
        join(app.folder, "multi.txt"),
        `${editedLines.join("\n")}\n`,
      );
      await writeFile(join(app.folder, "notes.md"), "# Updated for commit\n");
      await writeFile(join(app.folder, "scratch.txt"), "remove me\n");

      await openReading(page, app, false, "git");

      // Commit stays disabled with 0 staged changes even when message is entered.
      const commitInput = page.getByRole("textbox", {
        name: "Commit message",
        exact: true,
      });
      const commitSubmit = page.locator(
        '[data-iori-action="git-commit-submit"]',
      );
      await commitInput.fill("Should stay disabled");
      await expect(commitSubmit).toBeVisible();
      const message = (await commitInput.boundingBox())!;
      expect((await commitSubmit.boundingBox())!.y).toBeGreaterThanOrEqual(
        message.y + message.height,
      );
      await expect(commitSubmit).toBeDisabled();
      await expect(
        page.getByRole("button", { name: "Stage all and commit" }),
      ).toBeEnabled();
      await expect(
        page.getByRole("button", { name: "Publish branch" }),
      ).toBeVisible();

      // Stage only the first hunk of multi.txt; also check Split diff divider resize.
      await page
        .locator(
          '[data-iori-action="git-change-select"][data-area="unstaged"][data-path="multi.txt"]',
        )
        .click();
      await page.locator('[data-iori-action="git-diff-split"]').click();
      const multi = diffFile(page, "multi.txt", "unstaged");
      const splitResize = multi.locator(
        '[data-iori-action="git-split-diff-resize"]',
      );
      await expect(splitResize).toBeVisible();
      await splitResize.focus();
      await page.keyboard.press("ArrowRight");
      await expect(splitResize).toHaveAttribute("aria-valuenow", "52");
      await splitResize.dblclick();
      await expect(splitResize).toHaveAttribute("aria-valuenow", "50");
      await page.locator('[data-iori-action="git-diff-split"]').click();
      const stageHunk = multi
        .locator('[data-iori-action="git-hunk-stage"]')
        .first();
      await expect(stageHunk).toBeVisible();
      await stageHunk.click();
      await expect(
        page.locator(
          '[data-iori-action="git-change-select"][data-area="staged"][data-path="multi.txt"]',
        ),
      ).toBeVisible();
      await expect(
        page.locator(
          '[data-iori-action="git-change-select"][data-area="unstaged"][data-path="multi.txt"]',
        ),
      ).toBeVisible();

      // Discard untracked scratch.txt via confirmation dialog (Cancel focused first).
      const scratchRow = change(page, "scratch.txt");
      await scratchRow.hover();
      await page
        .locator(
          '[data-iori-action="git-discard-file"][data-path="scratch.txt"]',
        )
        .click();
      const discardDialog = page.locator('[data-iori-dialog="git-discard"]');
      await expect(discardDialog).toBeVisible();
      const cancelBtn = discardDialog.getByRole("button", { name: "Cancel" });
      await expect(cancelBtn).toBeFocused();
      await cancelBtn.click();
      await expect(discardDialog).toBeHidden();
      await expect(scratchRow).toBeVisible();

      await scratchRow.hover();
      await page
        .locator(
          '[data-iori-action="git-discard-file"][data-path="scratch.txt"]',
        )
        .click();
      await expect(discardDialog).toBeVisible();
      await page.locator('[data-iori-action="git-discard-confirm"]').click();
      await expect(discardDialog).toBeHidden();
      await expect(scratchRow).toHaveCount(0);

      // Stage notes.md, unstage it, then stage again and commit staged changes.
      const notesRow = page.locator(
        '[data-iori-action="git-change-select"][data-area="unstaged"][data-path="notes.md"]',
      );
      await notesRow.hover();
      await page
        .locator('[data-iori-action="git-stage-file"][data-path="notes.md"]')
        .click();
      const stagedNotesRow = page.locator(
        '[data-iori-action="git-change-select"][data-area="staged"][data-path="notes.md"]',
      );
      await expect(stagedNotesRow).toBeVisible();
      await stagedNotesRow.hover();
      await page
        .locator('[data-iori-action="git-unstage-file"][data-path="notes.md"]')
        .click();
      await expect(notesRow).toBeVisible();
      await notesRow.hover();
      await page
        .locator('[data-iori-action="git-stage-file"][data-path="notes.md"]')
        .click();
      await expect(stagedNotesRow).toBeVisible();

      await commitInput.fill("Step 2-B commit");
      await expect(commitSubmit).toBeEnabled();
      await commitSubmit.click();
      await expect(commitInput).toHaveValue("");

      // Push to bare remote (sets upstream automatically); pull stays disabled until upstream exists.
      const remote = page.locator('[data-iori-part="git-remote-bar"]');
      let action = await gitRemoteActions(page);
      await expect(action("pull")).toBeDisabled();
      await action("push").click();
      await expect(remote).toHaveAttribute("data-has-upstream", "true");
      await expect(page.getByText("push completed.")).toBeVisible();
      action = await gitRemoteActions(page);
      await expect(action("pull")).toBeEnabled();
      await action("pull").press("Escape");
      expect(git(remoteDir, "log", "-1", "--pretty=%s").trim()).toBe(
        "Step 2-B commit",
      );

      // Toggling amend with an empty message pre-fills HEAD's commit message.
      const amendMenu = page.getByRole("button", { name: "Amend last commit" });
      const amendCheckbox = page.getByRole("menuitemcheckbox", {
        name: "Amend last commit",
      });
      await amendMenu.click();
      await expect(amendCheckbox).not.toBeChecked();
      await amendCheckbox.click();
      await expect(commitInput).toHaveValue("Step 2-B commit");
      await expect(commitSubmit).toBeEnabled();
      await amendMenu.click();
      await expect(amendCheckbox).toBeChecked();
      await amendCheckbox.click();
      await expect(commitInput).toHaveValue("");

      // Push a new commit from a peer clone, then fetch and pull --ff-only.
      git(tempBase, "clone", remoteDir, peerDir);
      git(peerDir, "config", "user.name", "Peer");
      git(peerDir, "config", "user.email", "peer@example.com");
      await writeFile(join(peerDir, "remote.txt"), "from remote\n");
      git(peerDir, "add", "remote.txt");
      git(peerDir, "commit", "-m", "Remote commit");
      git(peerDir, "push");

      action = await gitRemoteActions(page);
      await action("fetch").click();
      const branch = remote.locator('[data-iori-part="git-branch-state"]');
      await expect(branch).toContainText("↓1");
      await expect(page.getByText("fetch completed.")).toBeVisible();
      action = await gitRemoteActions(page);
      await action("pull").click();
      await expect(branch).not.toContainText("↓1");

      await amendMenu.click();
      await amendCheckbox.click();
      await expect(commitInput).toHaveValue("Remote commit");
      await commitInput.fill("Edited draft");
      await amendMenu.click();
      await amendCheckbox.click();
      await expect(commitInput).toHaveValue("Edited draft");

      await page.locator('[data-iori-action="git-mode-history"]').click();
      const remoteCommit = page.locator(
        '[data-iori-action="git-commit-select"]',
        {
          hasText: "Remote commit",
        },
      );
      await expect(remoteCommit).toBeVisible();
      await remoteCommit.click();
      const commitDetailResize = page.locator(
        '[data-iori-action="git-commit-detail-resize"]',
      );
      await expect(commitDetailResize).toBeVisible();
      await commitDetailResize.focus();
      await page.keyboard.press("ArrowDown");
      await expect(commitDetailResize).toHaveAttribute("aria-valuenow", /\d+/u);
    } finally {
      await rm(tempBase, { recursive: true, force: true });
    }
  },
);

test(
  "横向きのGitで変更一覧と上部の操作を一緒にスクロールできる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files(
      Object.fromEntries(
        Array.from({ length: 30 }, (_, index) => [
          `entry-${100 + index}.txt`,
          "new\n",
        ]),
      ),
    );
    await page.setViewportSize({ width: 844, height: 390 });
    await openReading(page, app, true, "git");
    const list = page.locator('[data-iori-scroll="git-changes"]');
    const commit = page.getByRole("textbox", { name: "Commit message" });
    await expect(commit).toBeInViewport();
    await expect(list.getByRole("button", { name: /entry-100/ })).toBeVisible();
    await list.press("End");
    await expect(
      list.getByRole("button", { name: /entry-129/ }),
    ).toBeInViewport();
    await expect(commit).not.toBeInViewport();
    await list.press("Home");
    await expect(commit).toBeInViewport();
  },
);

test(
  "PCでGitの幅を狭めると一覧から連続差分へ移り、一覧に戻れる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({ "a.txt": "First change\n", "b.txt": "Second change\n" });
    await openReading(page, app, false, "git");
    const first = change(page, "a.txt");
    const diff = page.locator('[data-iori-scroll="git-diff"]');
    await expect(diff).toContainText("First change");
    await page.setViewportSize({ width: 900, height: 800 });
    await expect(first).toBeVisible();
    await expect(diff).toBeHidden();
    await first.click();
    await expect(first).toBeHidden();
    await expect(diff.getByText("First change")).toBeInViewport();
    await expect(diff.getByText("Second change")).toBeInViewport();
    await page.getByRole("button", { name: "Back to changes" }).click();
    await expect(first).toBeVisible();
    await expect(first).not.toHaveAttribute("aria-current", "true");
  },
);

test(
  "同じパスのステージ済み・未ステージ・ブランチ全体で確認済みとコメントを区別し、行数が変わらない編集を検出する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    git(app.folder, "checkout", "-b", "feature");
    await app.files({ "notes.md": "Staged version\n" });
    git(app.folder, "add", "notes.md");
    await app.files({ "notes.md": "Pending version\n" });
    await openReading(page, app, false, "git");
    const staged = diffFile(page, "notes.md", "staged");
    const pending = diffFile(page, "notes.md", "unstaged");
    const stagedCheck = staged.getByRole("button", { name: "Viewed" });
    const pendingCheck = pending.getByRole("button", { name: "Viewed" });
    const count = page.locator('[data-iori-part="git-viewed-count"]');
    await expect(staged).toContainText("Staged version");
    await expect(pending).toContainText("Pending version");
    await expect(count).toHaveText("Viewed 0/2");
    await addComment(staged, "Review index");
    await addComment(pending, "Review pending");
    await expect(pending).not.toContainText("Review index");
    await expect(staged).not.toContainText("Review pending");
    await stagedCheck.click();
    await expect(stagedCheck).toHaveAttribute("aria-pressed", "true");
    await expect(pendingCheck).toHaveAttribute("aria-pressed", "false");
    await expect(count).toHaveText("Viewed 1/2");
    await pendingCheck.click();
    await expect(count).toHaveText("Viewed 2/2");
    await page.getByRole("button", { name: "Branch diff" }).click();
    const branch = diffFile(page, "notes.md");
    await expect(branch).toContainText("Pending version");
    await expect(
      branch.getByRole("button", { name: "Viewed" }),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(
      branch.locator('[data-iori-part="diff-comment-card"]'),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Working tree", exact: true })
      .click();
    await expect(count).toHaveText("Viewed 2/2");
    await app.files({ "notes.md": "Revised version\n" });
    await expect(pending).toContainText("Revised version");
    await expect(pendingCheck).toHaveAttribute("aria-pressed", "false");
    await expect(stagedCheck).toHaveAttribute("aria-pressed", "true");
    await expect(count).toHaveText("Viewed 1/2");
  },
);

test(
  "コメント追加でツールバーが動かず、一覧からの全件削除は確認して取り消せる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({ "a.txt": "First\n", "b.txt": "Second\n" });
    await openReading(page, app, false, "git");
    const first = diffFile(page, "a.txt");
    const second = diffFile(page, "b.txt");
    await expect(first).toContainText("First");
    const find = page.getByRole("button", { name: "Find in diff" });
    const position = await find.boundingBox();
    await addComment(first, "First review");
    await expect(page.getByRole("button", { name: "1 comment" })).toBeVisible();
    expect(await find.boundingBox()).toEqual(position);
    await addComment(second, "Second review");
    const comments = page.getByRole("button", { name: "2 comments" });
    const clear = page
      .getByRole("dialog", { name: "2 comments" })
      .getByRole("button", { name: "Delete all" });
    const confirm = page.getByRole("dialog", { name: "Delete 2 comments?" });
    await comments.click();
    await clear.click();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(first).toContainText("First review");
    await expect(second).toContainText("Second review");
    await comments.click();
    await clear.click();
    await confirm.getByRole("button", { name: "Delete all" }).click();
    await expect(confirm).toBeHidden();
    await expect(
      page.locator('[data-iori-part="diff-comments-bar"]'),
    ).toBeHidden();
    await expect(first).not.toContainText("First review");
    await expect(second).not.toContainText("Second review");
  },
);

test(
  "複数ファイルのレビューコメントをAgentにまとめて挿入し、送信前に追記できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({ "a.txt": "First\n", "b.txt": "Second\n" });
    const { terminal } = await app.request("cli.launch", {
      cwd: app.folder,
      cliId: app.cliId,
    });
    await openReading(page, app, false, "git");
    await addComment(diffFile(page, "a.txt"), "Edit first");
    await addComment(diffFile(page, "b.txt"), "Edit second");
    await page.getByRole("button", { name: "Send comments to Agent" }).click();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-stream-state",
      "ready",
    );
    // If the insertion submitted Enter, this suffix would reach the CLI on a separate line.
    await sendLine(visibleTerminal(page), " please");
    const output = await app.terminalText(
      terminal.id,
      /ACTOR_INPUT:.*Edit second please/u,
    );
    expect(output).toContain("a.txt:L1");
    expect(output).toContain("Edit first");
    expect(output).toContain("b.txt:L1");
  },
);

test(
  "大きい差分の途中で確認済みにしても次のファイルの先頭を読み、並べて表示で検索した位置に復帰できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({
      "a.txt": Array.from({ length: 500 }, (_, i) => `line-${i + 1}\n`).join(
        "",
      ),
      "b.txt":
        "Beginning of next file\n" +
        "more\n".repeat(100) +
        "End of next file\n",
    });
    git(app.folder, "add", "a.txt", "b.txt");
    await openReading(page, app, false, "git");
    const first = diffFile(page, "a.txt");
    const next = diffFile(page, "b.txt");
    const header = first.locator('[data-iori-part="diff-header"]');
    const toggle = header.locator('[data-iori-action="git-diff-toggle"]');
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await first.getByRole("button", { name: "Show diff" }).click();
    await expect(first.getByText("line-1", { exact: true })).toBeInViewport();
    await page.getByRole("button", { name: "Side by side" }).click();
    await page.getByRole("button", { name: "Find in diff" }).click();
    const query = page.getByRole("textbox", { name: "Find", exact: true });
    await query.fill("line-425");
    await query.press("Enter");
    const hit = first.locator(
      '[data-iori-scroll="git-diff-split"] [data-iori-part="search-current"]',
    );
    await expect(hit).toHaveText("line-425");
    await expect(hit).toBeInViewport();
    await query.press("Escape");
    const line = first.getByText("line-425", { exact: true });
    await expect(line).toBeInViewport();
    await page.reload();
    await expect(
      first
        .locator('[data-iori-scroll="git-diff-split"]')
        .getByText("line-425", { exact: true }),
    ).toBeInViewport();
    await expect(header).toBeInViewport({ ratio: 1 });
    const viewed = header.getByRole("button", { name: "Viewed" });
    await viewed.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(viewed).toBeFocused();
    await expect(header).toBeInViewport({ ratio: 1 });
    await expect(next.getByText("Beginning of next file")).toBeInViewport();
    await expect(next.getByText("End of next file")).not.toBeInViewport();
    await change(page, "a.txt").click();
    await expect(first.getByText("line-1", { exact: true })).toBeInViewport();
    await first.getByText("line-1", { exact: true }).hover();
    await page.mouse.wheel(0, 2400);
    await expect(
      first.getByText("line-1", { exact: true }),
    ).not.toBeInViewport();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(next.getByText("Beginning of next file")).toBeInViewport();
    const stream = page.locator('[data-iori-scroll="git-diff"]');
    expect((await header.boundingBox())!.y).toBeCloseTo(
      (await stream.boundingBox())!.y,
      0,
    );
  },
);

test(
  "変更ファイルが512件を超えても最後の差分を開き、Ctrl+Enterでコミットして履歴からも読める",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files(
      Object.fromEntries(
        Array.from({ length: 513 }, (_, i) => [
          `entry-${1000 + i}.txt`,
          `Content ${i}\n`,
        ]),
      ),
    );
    git(app.folder, "add", ".");
    await openReading(page, app, false, "git");
    await expect(
      page.locator('[data-iori-part="git-viewed-count"]'),
    ).toHaveText("Viewed 0/513");
    const path = "entry-1512.txt";
    const last = diffFile(page, path).getByText("Content 512");
    await page.locator('[data-iori-scroll="git-changes"]').press("End");
    await change(page, path).click();
    await expect(last).toBeInViewport();
    const message = page.getByRole("textbox", {
      name: "Commit message",
      exact: true,
    });
    await message.fill("Add many files\n\nAll entries");
    await message.press("Control+Enter");
    await expect(message).toHaveValue("");
    await page.getByRole("tab", { name: "History" }).click();
    await page.getByRole("button", { name: /Add many files/ }).click();
    await expect(
      page.locator('[data-iori-part="commit-message"]'),
    ).toContainText("All entries");
    await expect(
      page.getByRole("button", { name: "Changed files 513" }),
    ).toBeVisible();
    const files = page.locator('[data-iori-scroll="git-commit-files"]');
    await files.press("End");
    await files.getByRole("button", { name: /entry-1512/ }).click();
    await expect(last).toBeInViewport();
  },
);

async function openGitWithFiles(page: Page, app: App) {
  await openReading(page, app, false, "files");
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page.locator('[data-iori-action="workspace-open-git"]').click();
  return {
    files: page.getByRole("tab", { name: "Files", exact: true }),
    git: page.getByRole("tab", { name: "Git", exact: true }),
  };
}

test(
  "切断中にFilesからGitへ戻っても確認済みを保持し、再接続で変更を再確認する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({ "notes.md": "Review me\n" });
    const tabs = await openGitWithFiles(page, app);
    const count = page.locator('[data-iori-part="git-viewed-count"]');
    await diffFile(page, "notes.md")
      .getByRole("button", { name: "Viewed" })
      .click();
    await expect(count).toHaveText("Viewed 1/1");
    await app.setOffline(true);
    await tabs.files.click();
    await tabs.git.click();
    await expect(count).toHaveText("Viewed 1/1");
    await app.files({ "other.txt": "other\n" });
    await app.setOffline(false);
    await expect(count).toHaveText("Viewed 1/2");
    await app.files({ "notes.md": "Changed\n" });
    await expect(count).toHaveText("Viewed 0/2");
  },
);

test(
  "確認済みの要求中に変更通知が届いてもクリックが取り消されない",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files(
      Object.fromEntries(
        Array.from({ length: 50 }, (_, i) => [
          "item-" + (100 + i) + ".txt",
          "new\n",
        ]),
      ),
    );
    await openReading(page, app, false, "git");
    await page.locator('[data-iori-scroll="git-changes"]').press("End");
    const check = page.locator(
      '[data-iori-action="git-toggle-viewed"][data-path="item-149.txt"]',
    );
    await app.faults.hold("git.changeFingerprints");
    await check.click();
    await app.files({ "item-150.txt": "another\n" });
    await expect(
      page.locator('[data-iori-part="git-viewed-count"]'),
    ).toHaveText("Viewed 0/51");
    await app.faults.clear();
    await expect(check).toHaveAttribute("aria-pressed", "true");
  },
);

test(
  "横向きタブレットでキーボードが開いてもコミットメッセージを入力し続けられる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({ "notes.md": "edited\n" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await openReading(page, app, false, "git");
    await change(page, "notes.md").click();
    const input = page.getByRole("textbox", {
      name: "Commit message",
      exact: true,
    });
    await input.fill("first");
    await page.setViewportSize({ width: 1280, height: 440 });
    await expect(input).toBeInViewport();
    await page.keyboard.type(" second");
    await expect(input).toHaveValue("first second");
  },
);

test(
  "編集中のコメントと未保存の入力を残し、ほかのコメントだけを送信する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({ "a.txt": "First\n", "b.txt": "Second\n" });
    const { terminal } = await app.request("cli.launch", {
      cwd: app.folder,
      cliId: app.cliId,
    });
    await openReading(page, app, false, "git");
    const file = diffFile(page, "a.txt");
    await addComment(file, "Before editing");
    await addComment(diffFile(page, "b.txt"), "Ready");
    await file.getByRole("button", { name: "Edit", exact: true }).click();
    const editor = file.locator('[data-iori-field="diff-comment-input"]');
    await editor.fill("Still editing");
    const send = page.getByRole("button", { name: "Send comments to Agent" });
    await send.click();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-stream-state",
      "ready",
    );
    await sendLine(visibleTerminal(page), " please");
    const output = await app.terminalText(
      terminal.id,
      /ACTOR_INPUT:.*Ready please/u,
    );
    expect(output).not.toContain("Before editing");
    expect(output).not.toContain("Still editing");
    await page.getByRole("tab", { name: "Git", exact: true }).click();
    await expect(editor).toHaveValue("Still editing");
    await expect(send).toBeDisabled();
    await expect(page.getByRole("button", { name: "1 comment" })).toBeVisible();
  },
);

async function enableDiffWrap(page: Page) {
  const wrap = page.getByRole("button", { name: "Wrap lines" });
  if ((await wrap.getAttribute("aria-pressed")) !== "true") await wrap.click();
  await expect(wrap).toHaveAttribute("aria-pressed", "true");
}

async function expectStart(page: Page, path: string) {
  const file = diffFile(page, path);
  const header = file.locator('[data-iori-part="diff-header"]');
  const stream = page.locator('[data-iori-scroll="git-diff"]');
  const first = file.getByText("First " + path, { exact: true });
  await expect(first).toBeInViewport({ ratio: 1 });
  await expect(file).toHaveAttribute("aria-current", "true");
  await expect(header).toBeInViewport({ ratio: 1 });
  const box = (await header.boundingBox())!;
  const top = (await stream.boundingBox())!.y;
  expect(box.y).toBeCloseTo(top, 0);
  expect((await file.boundingBox())!.y).toBeCloseTo(top, 0);
  expect((await first.boundingBox())!.y).toBeGreaterThanOrEqual(
    box.y + box.height,
  );
}

test(
  "スマホで長い差分の末尾付近を選ぶと変更と履歴の両方で見出しと先頭行を読める",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files(
      Object.fromEntries(
        Array.from({ length: 45 }, (_, i) => {
          const path = "long-" + (100 + i) + ".txt";
          return [path, "First " + path + "\n" + "more\n".repeat(300)];
        }),
      ),
    );
    git(app.folder, "add", ".");
    await openReading(page, app, true, "git");
    const path = "long-143.txt";
    await page.locator('[data-iori-scroll="git-changes"]').press("End");
    await change(page, path).tap();
    await expectStart(page, path);
    await page.getByRole("button", { name: "Back to changes" }).tap();
    git(app.folder, "commit", "-m", "Long files");
    await expect(change(page, path)).toBeHidden();
    await page.getByRole("tab", { name: "History" }).tap();
    await page.getByRole("button", { name: /Long files/ }).tap();
    const files = page.locator('[data-iori-scroll="git-commit-files"]');
    await files.press("End");
    await files.getByRole("button", { name: /long-143/ }).tap();
    await expectStart(page, path);
  },
);

test(
  "折り返した差分でFilesとGitを繰り返し切り替えても表示行がずれない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({
      "long.txt": Array.from(
        { length: 350 },
        (_, i) => "line-" + i + " " + "text ".repeat(45) + "\n",
      ).join(""),
    });
    const tabs = await openGitWithFiles(page, app);
    await enableDiffWrap(page);
    const file = diffFile(page, "long.txt");
    await expect(file.getByText(/^line-0 /)).toBeInViewport();
    const stream = page.locator('[data-iori-scroll="git-diff"]');
    await stream.hover();
    await page.mouse.wheel(0, 2400);
    await expect(file.getByText(/^line-0 /)).not.toBeInViewport();
    const rows = file.locator("[data-iori-new-line]");
    const middle = rows.nth(Math.floor((await rows.count()) / 2));
    await expect(middle).toBeInViewport();
    const line = await middle.getAttribute("data-iori-new-line");
    const target = file.locator('[data-iori-new-line="' + line + '"]');
    const original = (await target.boundingBox())!.y;
    for (let i = 0; i < 2; i++) {
      await tabs.files.click();
      await tabs.git.click();
      await expect(target).toBeInViewport();
      expect((await target.boundingBox())!.y).toBeCloseTo(original, 0);
    }
  },
);

test(
  "Filesからの復帰とcommit後も差分の構文色分けが残る",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({
      "notes.md": "New\n",
      "code.ts": "export const value = 1;\n",
      "other.ts": "export const test = 2;\n",
    });
    git(app.folder, "add", "notes.md");
    const tabs = await openGitWithFiles(page, app);
    const highlighted = async () => {
      for (const path of ["code.ts", "other.ts"])
        await expect(
          diffFile(page, path).locator("[data-syntax]").first(),
        ).toBeVisible();
    };
    await highlighted();
    await tabs.files.click();
    await tabs.git.click();
    await highlighted();
    const input = page.getByRole("textbox", {
      name: "Commit message",
      exact: true,
    });
    await input.fill("Notes");
    await input.press("Control+Enter");
    await expect(change(page, "notes.md")).toBeHidden();
    await expect(input).toHaveValue("");
    await highlighted();
    // Wait for a replacement revision with the same number of visible rows.
    await app.files({ "code.ts": "export const updated = 3;\n" });
    await expect(diffFile(page, "code.ts")).toContainText("updated");
    await highlighted();
  },
);

test(
  "PCで差分の下の行にコメントを追加してもFilesとGitのタブが隠れない",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({ "a.txt": "row\n".repeat(30) });
    const tabs = await openGitWithFiles(page, app);
    const file = diffFile(page, "a.txt");
    const add = file.locator(
      '[data-iori-action="diff-add-comment"][data-line="30"]',
    );
    await add.hover();
    const top = (await tabs.git.boundingBox())!.y;
    await add.click();
    const input = file.getByRole("textbox", { name: "Comment", exact: true });
    await expect(input).toBeFocused();
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(tabs.files).toBeInViewport({ ratio: 1 });
    await expect(tabs.git).toBeInViewport({ ratio: 1 });
    expect((await tabs.git.boundingBox())!.y).toBe(top);
  },
);

test(
  "スマホで行番号を長押ししてコメントを追加すると入力欄にフォーカスが移る",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({ "a.txt": "First\n" });
    await openReading(page, app, true, "git");
    await change(page, "a.txt").tap();
    const file = diffFile(page, "a.txt");
    await longPress(file.locator('[data-iori-new-line="1"] .reading-gutter'));
    const add = page.getByRole("menuitem", { name: /Add comment/ });
    await add.tap();
    await expect(add).toBeHidden();
    await expect(
      file.getByRole("textbox", { name: "Comment", exact: true }),
    ).toBeFocused();
  },
);

test(
  "ステージした長い差分に下から戻るときに操作した分だけ移動する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({
      "a.txt": "context\n".repeat(180) + "End of first file\n",
      "b.txt": "Start of second file\n",
    });
    git(app.folder, "add", "a.txt", "b.txt");
    await openReading(page, app, false, "git");
    const scrollBack = async () => {
      const first = diffFile(page, "a.txt");
      await expect(
        first.getByRole("button", { name: "Unstage hunk" }),
      ).toBeInViewport();
      await change(page, "b.txt").click();
      const last = diffFile(page, "b.txt");
      await expect(last.getByText("Start of second file")).toBeInViewport();
      const stream = page.locator('[data-iori-scroll="git-diff"]');
      const top = (await stream.boundingBox())!.y;
      expect((await last.boundingBox())!.y).toBeCloseTo(top, 0);
      await stream.hover();
      const distance = 120;
      await page.mouse.wheel(0, -distance);
      await expect(first.getByText("End of first file")).toBeInViewport();
      await expect(change(page, "a.txt")).toHaveAttribute(
        "aria-current",
        "true",
      );
      expect((await last.boundingBox())!.y).toBeCloseTo(top + distance, 0);
    };
    await scrollBack();
    await page.getByRole("button", { name: "Side by side" }).click();
    await change(page, "a.txt").click();
    await scrollBack();
  },
);

test(
  "短い差分の末尾から少し上にスクロールしても操作した分だけ移動する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.files({
      "a.txt": "First\n",
      "b.txt": "Second\n",
      "c.txt": "Third\n",
    });
    await openReading(page, app, false, "git");
    await expect(diffFile(page, "b.txt").getByText("Second")).toBeInViewport();
    await change(page, "c.txt").click();
    const last = diffFile(page, "c.txt");
    await expect(last.getByText("Third")).toBeInViewport();
    await expect(last).toHaveAttribute("aria-current", "true");
    const stream = page.locator('[data-iori-scroll="git-diff"]');
    const top = (await stream.boundingBox())!.y;
    expect((await last.boundingBox())!.y).toBeCloseTo(top, 0);
    await stream.hover();
    const distance = 30;
    await page.mouse.wheel(0, -distance);
    await expect(change(page, "b.txt")).toHaveAttribute("aria-current", "true");
    expect((await last.boundingBox())!.y).toBeCloseTo(top + distance, 0);
  },
);
