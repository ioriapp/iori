import type { Page } from "@playwright/test";
import {
  test,
  expect,
  visibleTerminal,
  terminalId,
  type App,
} from "./fixtures/test.ts";
import { git, repository } from "./support/reading.ts";
import { openPath } from "./fixtures/journeys.ts";

test(
  "ForgeのPRとCIの状態とIssueを表示しIssueから始める",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const forge = await app.host.forge();
    await app.open(page);
    await openPath(page, forge.repository, app.hostKey);
    await expect(
      page.getByRole("button", { name: "CI failed", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Pull request #5 open", exact: true }),
    ).toBeVisible();
    await page
      .locator(
        `[data-iori-action="repository-issues"][data-iori-repository-path="${forge.repository}"]`,
      )
      .click();
    const search = page.getByRole("searchbox", {
      name: "Search by title or number",
    });
    await search.fill("#3");
    await expect(page.locator('[data-iori-issue="75"]')).toHaveCount(0);
    await page.locator('[data-iori-issue="3"]').click();
    await expect(page.locator('[data-iori-part="issue-body"]')).toContainText(
      "Issue body",
    );
    await page.locator('[data-iori-action="issues-closed"]').click();
    await expect(page.locator('[data-iori-part="issue-body"]')).toHaveCount(0);
    await page.locator('[data-iori-action="issues-open"]').click();
    await page.locator('[data-iori-issue="3"]').click();
    await page.locator('[data-iori-action="issue-start"]').click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Here (without a worktree)", exact: true })
      .click();
    const id = await terminalId(visibleTerminal(page));
    await app.terminalText(id, "ACTOR_PROMPT:");
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-host-key",
      app.hostKey,
    );
  },
);

test(
  "Issues検索で自動取得の上限に達したら続きを読み込める",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const forge = await app.host.forge({ issueCount: 251 });
    await app.open(page);
    await openPath(page, forge.repository, app.hostKey);
    await page
      .locator(
        `[data-iori-action="repository-issues"][data-iori-repository-path="${forge.repository}"]`,
      )
      .click();
    await expect(page.locator('[data-iori-issue="251"]')).toBeVisible();
    await page
      .getByRole("searchbox", { name: "Search by title or number" })
      .fill("#51");
    const more = page.getByRole("button", { name: "Load more" });
    await expect(more).toBeEnabled();
    await expect(page.locator('[data-iori-issue="51"]')).toHaveCount(0);
    await more.click();
    await expect(page.locator('[data-iori-issue="51"]')).toBeVisible();
  },
);

test(
  "Issuesのラベル読み込み中は空表示を出さず取得完了後にラベルを表示する",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const forge = await app.host.forge();
    await app.open(page);
    await openPath(page, forge.repository, app.hostKey);
    await app.faults.hold("forge.issues.labels");
    await page
      .locator(
        `[data-iori-action="repository-issues"][data-iori-repository-path="${forge.repository}"]`,
      )
      .click();
    await page.locator('[data-iori-action="issues-labels"]').click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(menu).toContainText("Loading");
    await expect(menu).not.toContainText("There are no labels.");
    await app.faults.clear();
    await expect(
      menu.locator(
        '[data-iori-action="issues-label"][data-iori-label="agent-ready"]',
      ),
    ).toBeVisible();
    await expect(menu).not.toContainText("Loading");
  },
);

test(
  "CIログの検索・エラー移動・PC折返し・file:lineからFiles起動・他worktreeのAgentへの失敗送信を行える",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const forge = await app.host.forge({
      log: [
        "setup step output",
        "##[error]base.txt:1: assertion failed in build",
        "trailing summary line",
      ].join("\n"),
    });
    const cliList = await app.request("cli.list", {});
    const launched = await app.request("cli.launch", {
      cwd: forge.worktree,
      cliId: cliList.clis[0]!.id,
    });
    await app.open(page);
    await openPath(page, forge.repository, app.hostKey);

    const ciButton = page.getByRole("button", {
      name: "CI failed",
      exact: true,
    });
    await expect(ciButton).toBeVisible();
    await app.faults.hold("forge.ci.log");
    await ciButton.click();

    // The log's controls are in place while it loads, so nothing moves after.
    const sendButton = page.locator(
      '[data-iori-action="ci-send-failure-to-agent"]',
    );
    const findButton = page.locator('[data-iori-action="ci-log-find"]');
    const wrapButton = page.locator('[data-iori-action="ci-log-wrap"]');
    await expect(findButton).toBeDisabled();
    await expect(wrapButton).toBeDisabled();
    const sendBox = await sendButton.boundingBox();
    await app.faults.clear();

    const ciLog = page.locator('[data-iori-view="ci-log"]');
    await expect(ciLog).toBeVisible();
    await expect(ciLog).toContainText("assertion failed in build");
    await expect(ciLog).not.toContainText("##[error]");
    const head = git(forge.repository, "rev-parse", "HEAD").trim();
    await expect(page.locator('[data-iori-part="ci-commit"] code')).toHaveText(
      head.slice(0, 7),
    );

    await expect(findButton).toBeEnabled();
    expect(await sendButton.boundingBox()).toEqual(sendBox);

    // PC wrap toggle works on desktop.
    await wrapButton.click();
    await expect(ciLog).toHaveAttribute("data-wrap", "true");

    // Error jump bar shows the error count and allows jumping.
    await expect(
      page.locator('[data-iori-part="ci-log-error-count"]'),
    ).toHaveText("1");
    await page.locator('[data-iori-action="ci-log-next-error"]').click();
    await expect(
      page.locator('[data-iori-part="ci-log-error-count"]'),
    ).toHaveText("1/1");

    // Log search highlights matches and counts them.
    await findButton.click();
    await expect(
      page.locator('[data-iori-field="ci-log-find-input"]'),
    ).toBeFocused();
    await page.keyboard.type("assertion");
    await expect(
      page.locator('[data-iori-part="ci-log-find-count"]'),
    ).toHaveText("1/1");
    await expect(
      ciLog.locator('[data-iori-part="search-current"]'),
    ).toBeVisible();

    // Clicking a workspace-relative file:line link opens the file in Files View.
    await ciLog
      .locator('[data-iori-action="ci-log-file-link"][data-path="base.txt"]')
      .click();
    await expect(page.locator('[data-iori-view="files"]')).toBeVisible();
    await expect(page.locator('[data-iori-tab="base.txt"]')).toBeVisible();

    // Return to main's CI tab (no CLI on main) and send failure to feature worktree's CLI.
    await ciButton.click();
    await expect(sendButton).toBeEnabled();
    await sendButton.click();

    await expect(
      page.locator("[data-iori-current-worktree-path]"),
    ).toHaveAttribute("data-iori-current-worktree-path", forge.worktree);
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      launched.terminal.id,
    );
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-stream-state",
      "ready",
    );
    await expect(
      visibleTerminal(page).locator(".xterm-helper-textarea"),
    ).toBeFocused();
    // Text is inserted without Enter; pressing Enter directly submits the buffered CI failure prompt.
    await page.keyboard.press("Enter");
    await app.terminalText(
      launched.terminal.id,
      /ACTOR_INPUT:.*iori ci log 9/u,
    );
  },
);

test(
  "サイドバーのPRアイコンからPR詳細を開き、変更ファイルからGitブランチ差分へ遷移し、Enterを押さずにコメントをAgentへ送信できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const forge = await app.host.forge({ pr: "detail" });
    const cliList = await app.request("cli.list", {});
    const launched = await app.request("cli.launch", {
      cwd: forge.worktree,
      cliId: cliList.clis[0]!.id,
    });
    await app.open(page);
    await openPath(page, forge.repository, app.hostKey);

    const prButton = page.getByRole("button", {
      name: "Pull request #5 open",
      exact: true,
    });
    await expect(prButton).toBeVisible();
    await prButton.click();

    const prDetail = page.locator('[data-iori-part="pr-detail"]');
    await expect(prDetail).toBeVisible();
    await expect(prDetail).toContainText("Improve feature flow");
    await expect(prDetail).toContainText("PR summary body");
    await expect(prDetail).toContainText("enhancement");
    await expect(
      prDetail.locator('[data-iori-part="pr-ci-summary"]'),
    ).toBeVisible();

    // Changed files tab opens Git View in branch diff for the PR's base branch.
    await prDetail.getByRole("tab", { name: /Files/u }).click();
    await page
      .locator('[data-iori-action="pr-file-open"][data-path="base.txt"]')
      .click();
    await expect(page.locator('[data-iori-view="git"]')).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Branch diff", pressed: true }),
    ).toBeVisible();
    await expect(
      page.locator(
        '[data-iori-part="git-diff-file"][data-path="base.txt"][aria-current="true"]',
      ),
    ).toContainText("feature change");

    // Return to PR detail via sidebar mark and send inline review comment to Agent without Enter.
    await prButton.click();
    await expect(prDetail).toBeVisible();
    await prDetail.getByRole("tab", { name: /Comments/u }).click();
    await expect(page.locator('[data-iori-part="pr-comments"]')).toContainText(
      "Please guard edge case here.",
    );
    await page
      .locator('[data-iori-part="pr-comments"] article', {
        hasText: "Please guard edge case here.",
      })
      .locator('[data-iori-action="pr-comment-send"]')
      .click();

    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      launched.terminal.id,
    );
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-stream-state",
      "ready",
    );
    await expect(
      visibleTerminal(page).locator(".xterm-helper-textarea"),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    const terminalOutput = await app.terminalText(
      launched.terminal.id,
      /ACTOR_INPUT:/u,
    );
    const normalized = terminalOutput.replace(/\s+/gu, " ");
    expect(normalized).toContain("PR #5: Improve feature flow");
    expect(normalized).toContain("base.txt:2");
    expect(normalized).toContain("Please guard edge case here.");
  },
);

async function openPrForm(page: Page, app: App) {
  const forge = await app.host.forge({ pr: "create" });
  await app.open(page);
  await openPath(page, forge.repository, app.hostKey);

  // Select the unpushed feature worktree and open PR / CI from the New tab menu.
  await page.getByRole("button", { name: "feature", exact: true }).click();
  await expect(
    page.locator("[data-iori-current-worktree-path]"),
  ).toHaveAttribute("data-iori-current-worktree-path", forge.worktree);
  await page.locator('[data-iori-action="workspace-add-tab"]').click();
  await page.locator('[data-iori-action="workspace-open-ci"]').click();

  return page.locator('[data-iori-part="pr-create-form"]');
}

test(
  "画面サイズ変更後もPR作成フォームのタイトルと本文を保持する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const form = await openPrForm(page, app);
    const title = form.getByRole("textbox", { name: "Title" });
    const body = form.getByRole("textbox", { name: "Body" });
    await title.fill("Add PR UI");
    await body.fill("Summary\nAdd the creation form.");
    const check = async () => {
      await expect(title).toHaveValue("Add PR UI");
      await expect(body).toHaveValue("Summary\nAdd the creation form.");
    };
    await page.setViewportSize({ width: 700, height: 900 });
    await expect(
      page.getByRole("navigation", { name: "Workspace" }),
    ).toBeVisible();
    await check();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByRole("tab", { name: "PR / CI" })).toBeVisible();
    await check();
    await app.faults.hold("forge.pr");
    await form.locator('[data-iori-action="pr-create-submit"]').click();
    await expect(form).toHaveCount(0);
    await expect(page.getByText("PR created.")).toBeVisible();
    await app.faults.clear();
    await expect(page.locator('[data-iori-part="pr-detail"]')).toContainText(
      "#42",
    );
  },
);

test(
  "同じPR作成フォームでIssue候補を再取得し、Draftの解除も失敗後に再試行できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const form = await openPrForm(page, app);
    const issue = form.locator('[data-iori-field="pr-create-issue"]');
    await app.faults.fail("forge.issues.list");
    await issue.focus();
    await form.getByRole("textbox", { name: "Title" }).fill("Retry");
    await app.faults.clear();
    await issue.focus();
    await expect(form.locator("datalist option").first()).toBeAttached();
    await form.locator('[data-iori-action="pr-create-submit"]').click();
    const prDetail = page.locator('[data-iori-part="pr-detail"]');
    const ready = prDetail.getByRole("button", { name: "Ready for review" });
    await expect(ready).toBeVisible();
    await app.faults.fail("forge.pr.ready");
    await ready.click();
    await expect(prDetail.getByRole("alert")).toContainText(
      "Could not send. Check the connection and try again.",
    );
    await app.faults.clear();
    await ready.click();
    await expect(prDetail).toContainText("Open");
  },
);

test(
  "開いているPRが無いブランチでは既定DraftオンのPR作成フォームからPRを作成して詳細を表示できる",
  { tag: "@desktop" },
  async ({ page, registeredApp: app }) => {
    const createForm = await openPrForm(page, app);
    await expect(createForm).toBeVisible();
    await expect(
      createForm.locator('[data-iori-action="pr-create-draft"]'),
    ).toHaveAttribute("aria-checked", "true");

    await expect(
      createForm.getByRole("textbox", { name: "Title" }),
    ).toHaveValue("feature change");
    await createForm
      .locator('[data-iori-field="pr-create-title"]')
      .fill("Add PR UI");
    const issue = createForm.locator('[data-iori-field="pr-create-issue"]');
    await issue.fill("-3");
    await createForm.locator('[data-iori-action="pr-create-submit"]').click();
    await expect(issue).toHaveAttribute("aria-invalid", "true");
    await expect(createForm.getByRole("alert")).toContainText(
      "positive integer",
    );
    await issue.fill("3");
    await createForm.locator('[data-iori-action="pr-create-submit"]').click();

    const prDetail = page.locator('[data-iori-part="pr-detail"]');
    await expect(prDetail).toBeVisible();
    await expect(prDetail).toContainText("#42");
    await expect(prDetail).toContainText("Draft");
    await prDetail.getByRole("button", { name: "Ready for review" }).click();
    await expect(prDetail).toContainText("Open");
    await expect(
      prDetail.getByRole("button", { name: "Ready for review" }),
    ).toHaveCount(0);
  },
);

test(
  "モバイルでPRがないworktreeからPR作成画面とIssuesを開ける",
  { tag: "@phone" },
  async ({ page, registeredApp: app }) => {
    const forge = await app.host.forge({ pr: "create" });
    await app.open(page);
    await openPath(page, forge.repository, app.hostKey, true);
    await page.getByRole("button", { name: "Back to list" }).tap();
    await page.getByRole("button", { name: "feature", exact: true }).tap();
    await page
      .getByRole("navigation", { name: "Workspace" })
      .getByRole("button", { name: "PR / CI" })
      .tap();
    await page.locator('[data-iori-action="ci-section-pr"]').tap();
    await expect(
      page.locator('[data-iori-part="pr-create-form"]'),
    ).toBeVisible();
    await page.getByRole("button", { name: "New tab", exact: true }).tap();
    const picker = page.getByRole("dialog", { name: "New tab" });
    await picker.getByRole("button", { name: "Issues" }).tap();
    await expect(picker).toBeHidden();
    await expect(
      page.locator('[data-iori-action="issues-labels"]'),
    ).toBeVisible();
  },
);

test(
  "開始タブはForge判定前から、リポジトリ行は判定後に同じIssuesを開ける",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const forge = await app.host.forge();
    await app.open(page);
    await app.faults.hold("forge.issues.repository");
    await openPath(page, forge.repository, app.hostKey);
    const start = page.locator('[data-iori-view="workspace-start"]');
    const issues = start.getByRole("button", { name: "Issues" });
    await expect(start.getByRole("button", { name: "PR / CI" })).toBeVisible();
    await expect(issues).toBeVisible();
    const shortcut = page.locator('[data-iori-action="repository-issues"]');
    await expect(shortcut).toHaveCount(0);
    await app.faults.clear();
    await expect(shortcut).toBeVisible();
    const views = start.getByText("Views", { exact: true });
    const search = start.getByRole("textbox", { name: "Search", exact: true });
    await search.fill("Bash");
    await expect(views).toBeHidden();
    await search.fill("issues");
    await expect(views).toBeVisible();
    await page.keyboard.press("Enter");
    const tab = page.getByRole("tab", { name: "Issues", exact: true });
    await expect(tab).toBeVisible();
    await page.getByRole("tab", { name: "Files", exact: true }).click();
    await page.locator('[data-iori-action="repository-menu"]').click();
    await expect(
      page.getByRole("menuitem", { name: "New worktree" }),
    ).toBeVisible();
    await page.getByRole("menuitem", { name: "Issues" }).click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
  },
);

test(
  "IssuesからGit設定を開き、リモートなしとForge不明を区別できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    await repository(app.folder);
    await app.open(page);
    await openPath(page, app.folder, app.hostKey);
    await page
      .locator('[data-iori-view="workspace-start"]')
      .getByRole("button", { name: "Issues" })
      .click();
    await expect(
      page.getByText("No remotes. Add a remote in a Terminal."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Open workspace settings" }),
    ).toHaveCount(0);
    git(app.folder, "remote", "add", "origin", "../upstream.git");
    await page
      .locator('[data-iori-view="issues"]')
      .getByRole("button", { name: "Reload" })
      .click();
    await expect(
      page.getByText("This folder's repository has no known forge."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Open workspace settings" }).click();
    await expect(
      page.getByRole("heading", { name: "Git", exact: true }),
    ).toBeInViewport();
    await page.getByRole("button", { name: "Close", exact: true }).click();
  },
);
