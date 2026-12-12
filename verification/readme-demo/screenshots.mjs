import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium, devices, expect } from "@playwright/test";
import { inviteToText } from "../../packages/protocol/src/index.ts";
import { linkGit, writeFakeCli } from "../host/environment.mjs";
import { startHostTest } from "../host/process.mjs";
import { chromiumExecutable } from "../web/browser.mjs";
import { startWeb } from "../web/dev.mjs";

os.hostname = () => "workstation";
syncBuiltinESMExports();

const root = resolve(import.meta.dirname, "../..");
const imagesDir = join(root, "docs/images");
const fakeCli = new URL("./fake-cli.mjs", import.meta.url).href;
const hostnameHook = new URL("./hostname.mjs", import.meta.url).href;

const scenes = [
  "hero",
  "files-markdown",
  "team-board",
  "records",
  "worktrees-git",
  "automations",
  "mobile-attention",
  "mobile-terminal",
];
const { values } = parseArgs({
  options: { only: { type: "string" }, theme: { type: "string" } },
});
const selected = new Set(values.only?.split(",") ?? scenes);
for (const name of selected)
  assert.ok(
    scenes.includes(name),
    `--only expects one or more of: ${scenes.join(", ")}`,
  );
const themes = values.theme === undefined ? ["dark", "light"] : [values.theme];
assert.ok(
  themes.every((theme) => ["dark", "light"].includes(theme)),
  "--theme expects dark or light",
);

const initialLoginForm = `import { useState, type FormEvent } from "react";
import { signIn } from "./auth";

export function LoginForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError("");

    try {
      await signIn(data);
      setBusy(false);
    } catch {
      setError("Sign-in failed. Please try again.");
    }
  }

  return (
    <form onSubmit={submit}>
      <h1>Welcome back</h1>
      <label>Email <input name="email" /></label>
      <label>Password
        <input name="password" type="password" />
      </label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
`;

const fixedLoginForm = initialLoginForm
  .replace("      setBusy(false);\n", "")
  .replace("    }\n  }", "    } finally {\n      setBusy(false);\n    }\n  }");

const signInGuide = `# Sign-in retries

A failed request should never lock someone out of the sign-in form.

## Request states

| State | Submit button | Feedback |
| --- | --- | --- |
| Ready | Enabled | Sign in |
| Pending | Disabled | Signing in… |
| Failed | Enabled | Show an inline error |

## Retry behavior

When \`signIn\` fails, the form stays open. The user can correct a password and try again.

- Keep the email address in the form.
- Announce the error with \`role="alert"\`.
- Reset \`busy\` in the \`finally\` block, even if the request fails.

## Regression test

Run the form tests before merging the fix.

\`\`\`sh
npm test -- LoginForm
\`\`\`

Check that the second request succeeds without a page reload.
`;

async function loadForbiddenValues() {
  let contents;
  try {
    contents = await readFile(
      join(os.homedir(), ".config/iori/publish.json"),
      "utf8",
    );
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  // A JSON syntax error can otherwise include the private values themselves.
  try {
    const { forbidden } = JSON.parse(contents);
    if (
      Array.isArray(forbidden) &&
      forbidden.every((value) => typeof value === "string")
    )
      return forbidden;
  } catch {
    // Report only the name of the invalid field.
  }
  throw new Error("Expected a forbidden string array in publish.json");
}

async function prepareSampleRepository(projectsDir) {
  const repository = join(projectsDir, "acme-web");
  const settingsWorktree = join(projectsDir, "acme-web-settings");
  const loginWorktree = join(projectsDir, "login");
  await mkdir(join(repository, "src"), { recursive: true });
  await mkdir(join(repository, "docs"));
  await writeFile(
    join(repository, "docs/sign-in.md"),
    signInGuide.split("## Regression test")[0],
  );
  await writeFile(join(repository, "src/LoginForm.tsx"), initialLoginForm);
  await writeFile(
    join(repository, "src/App.tsx"),
    'import { LoginForm } from "./LoginForm";\n\nexport default function App() {\n  return <main><LoginForm /></main>;\n}\n',
  );
  await writeFile(
    join(repository, "README.md"),
    "# Acme Web\n\n[Sign-in retries](docs/sign-in.md)\n",
  );
  await writeFile(join(repository, ".gitignore"), "node_modules/\ndist/\n");
  await writeFile(
    join(repository, "tsconfig.json"),
    '{"compilerOptions":{"jsx":"react-jsx","strict":true}}\n',
  );
  await writeFile(
    join(repository, "src/auth.ts"),
    'export async function signIn(body: FormData) {\n  const response = await fetch("/api/session", { method: "POST", body });\n  if (!response.ok) throw new Error("Sign-in failed");\n}\n',
  );
  await writeFile(
    join(repository, "package.json"),
    JSON.stringify(
      { name: "acme-web", private: true, scripts: { test: "vitest run" } },
      null,
      2,
    ) + "\n",
  );
  const git = (cwd, ...args) =>
    execFileSync(
      "git",
      [
        "-C",
        cwd,
        "-c",
        "user.name=Alex Developer",
        "-c",
        "user.email=alex@example.invalid",
        ...args,
      ],
      { stdio: "pipe", env: { HOME: projectsDir, PATH: process.env.PATH } },
    );
  git(repository, "init", "-b", "main");
  git(repository, "add", ".");
  git(repository, "commit", "-m", "Add the sign-in form");
  git(
    repository,
    "worktree",
    "add",
    "-b",
    "feature/account-settings",
    settingsWorktree,
  );
  git(repository, "worktree", "add", "-b", "fix/login-retry", loginWorktree);
  const guide = join(loginWorktree, "docs/sign-in.md");
  await writeFile(guide, signInGuide);
  const modified = new Date("2026-09-17T09:30:00Z");
  await utimes(guide, modified, modified);
  return { repository, loginWorktree };
}

async function waitUntil(description, check, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(
    `Timed out waiting for: ${description}${lastError ? `\n${lastError}` : ""}`,
  );
}

async function assertNoForbiddenText(page, forbidden) {
  const found = await page.evaluate(
    (values) => {
      const normalize = (v) => v.toLowerCase().replace(/\s+/gu, "");
      let text = document.body.innerText;
      for (const el of document.querySelectorAll("input,textarea")) {
        if (el.checkVisibility()) text += "\n" + el.value;
      }
      const renderer = (element) => {
        for (let owner = element; owner; owner = owner.parentElement) {
          const key = Object.keys(owner).find((k) =>
            k.startsWith("__reactFiber$"),
          );
          for (let fiber = key && owner[key]; fiber; fiber = fiber.return) {
            for (
              let hook = fiber.memoizedState;
              hook && typeof hook === "object";
              hook = hook.next
            ) {
              const current = hook.memoizedState?.current;
              if (current?.element === element && current.buffer?.active)
                return current;
            }
          }
        }
      };
      for (const el of document.querySelectorAll(
        '[data-iori-view="terminal"][data-iori-displayed="true"] .xterm',
      )) {
        if (!el.checkVisibility()) continue;
        const terminal = renderer(el);
        if (!terminal) continue;
        const buffer = terminal.buffer.active;
        for (
          let row = buffer.viewportY;
          row < buffer.viewportY + terminal.rows;
          row++
        ) {
          text += "\n" + (buffer.getLine(row)?.translateToString() ?? "");
        }
      }
      const normalized = normalize(text);
      for (const value of values) {
        const n = normalize(value);
        if (n && normalized.includes(n)) return true;
      }
      return false;
    },
    [...forbidden, "/root/projects"],
  );
  assert.equal(found, false, "Forbidden value appeared on screen");
}

// Add past acme-web tasks at the web bridge. Records computes the table and
// charts from the same task format as the live Worker and Reviewer.
function sampleHistory(method, response) {
  if (method !== "teams.records") return;
  const frame = JSON.parse(response);
  if (!frame.ok) return;
  const { tasks } = frame.result;
  const codex = {
    cli: "codex",
    cliName: "Codex",
    model: "gpt-6-luna",
    effort: "low",
    serviceTier: "default",
  };
  const claude = {
    cli: "claude",
    cliName: "Claude Code",
    model: "sonnet",
    effort: "medium",
    serviceTier: "fast",
  };
  for (const [
    role,
    candidate,
    count,
    revised,
    seconds,
    input,
    output,
    cacheRead,
  ] of [
    ["Worker", codex, 11, 2, 172, 32000, 2400, 24500],
    ["Worker", claude, 9, 3, 117, 21500, 1680, 13400],
    ["Reviewer", codex, 8, 1, 71, 12400, 745, 9800],
    ["Reviewer", claude, 10, 2, 49, 16700, 1200, 12100],
  ]) {
    const task = tasks.find((entry) => entry.role === role);
    for (let i = 0; i < count; i++) {
      const id = `${role}-${candidate.cli}-${i}`;
      const revisions = Number(i < revised);
      const workMs = seconds * 1000;
      const createdAt = task.createdAt - (i + 1) * 86400000;
      tasks.push({
        id,
        role,
        teamId: task.teamId,
        team: task.team,
        version: task.version,
        conversation: id,
        title: task.title,
        difficulty: "medium",
        createdAt,
        decision: "accept",
        decidedAt: createdAt + workMs,
        revisions,
        agents: [
          {
            id,
            role,
            candidate,
            revisions,
            createdAt,
            workMs,
            tokens: { input, output, cacheRead },
          },
        ],
      });
    }
  }
  return JSON.stringify(frame);
}

async function runTheme(theme, forbidden) {
  const cleanups = [];
  const t = {
    after: (cleanup) => cleanups.push(cleanup),
    diagnostic: (text) => console.error(text),
  };
  const terminals = new Map();
  let host;
  let web;
  let browser;
  try {
    let ackDir;
    let sessionDir;
    host = await startHostTest(t, {
      environment: {
        TZ: "Asia/Tokyo",
        IORI_README_THEME: theme,
        NODE_OPTIONS: `--import ${hostnameHook}`,
      },
      prepareEnvironment: async (dataRoot) => {
        const bin = join(dataRoot, "bin");
        ackDir = join(dataRoot, "ack");
        sessionDir = join(dataRoot, "sessions");
        await mkdir(ackDir, { recursive: true });
        await mkdir(sessionDir, { recursive: true });
        await linkGit(bin);
        for (const name of ["claude", "codex"]) {
          await writeFakeCli(
            bin,
            name,
            `process.env.IORI_README_CLI = ${JSON.stringify(name)};\nawait import(${JSON.stringify(fakeCli)});\n`,
          );
        }
        return {
          IORI_README_ACK_DIR: ackDir,
          IORI_README_SESSION_DIR: sessionDir,
        };
      },
    });

    const projectsDir = join(host.dataRoot, "projects");
    const { repository, loginWorktree } =
      await prepareSampleRepository(projectsDir);

    // Create Team "Web team"
    const candidate = (id, cli, model, effort) => ({
      id,
      cli,
      model,
      ...(effort ? { effort, serviceTier: "default" } : {}),
      tools: [],
      minimum: "",
    });
    const { saved: team } = await host.client.request("teams.create", {
      definition: {
        name: "Web team",
        description: "Small changes, independent review",
        parent: candidate("parent", "claude", "sonnet"),
        instruction:
          "Help improve this web app. Delegate implementation to Worker and independent review to Reviewer.",
        roles: ["Worker", "Reviewer"].map((name) => ({
          id: name.toLowerCase(),
          name,
          when:
            name === "Worker"
              ? "Implement the fix"
              : "Review correctness and accessibility",
          limit: "1",
          reuse: true,
          split: false,
          instruction: "Work on the login form and report with iori report.",
          request: "Follow the parent request.",
          report: "Changes, verification, remaining risks.",
          candidates: Object.fromEntries(
            ["low", "medium", "high"].map((level) => [
              level,
              [candidate(`${name}-${level}`, "codex", "gpt-6-luna", "low")],
            ]),
          ),
        })),
      },
    });
    await host.client.request("teams.settings", {
      defaultTeam: team.id,
      limits: {},
    });

    const { invite } = await host.client.request("invite.create");
    const inviteText = inviteToText(invite);

    web = await startWeb({
      storageRoot: join(host.dataRoot, "client"),
      port: Number(process.env.IORI_PORT) || 0,
      transformResponse: sampleHistory,
    });
    const executablePath = await chromiumExecutable(chromium);
    browser = await chromium.launch({ executablePath, headless: true });
    const context = await browser.newContext({
      viewport: { width: 1520, height: 950 },
      timezoneId: "UTC",
      reducedMotion: "reduce",
      locale: "en-US",
      colorScheme: theme,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(web.url);

    // Pair the isolated client through the invitation flow.
    const connectBtn = page.getByRole("button", {
      name: "Connect with an invitation",
      exact: true,
    });
    if (await connectBtn.isVisible().catch(() => false)) {
      await connectBtn.click();
    }
    await page
      .getByRole("textbox", { name: "Invitation", exact: true })
      .fill(inviteText);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: "Register", exact: true }).click();
    await page
      .getByRole("button", { name: "Add folder", exact: true })
      .waitFor({ state: "visible" });

    // Set Display language=en and theme=dark/light
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator('[data-iori-action="settings-display"]').click();
    await page.locator('[data-iori-action="display-language"]').click();
    await page.locator('[data-iori-option="language-en"]').click();
    await page.locator('[data-iori-action="display-theme"]').click();
    await page.locator(`[data-iori-option="theme-${theme}"]`).click();
    await page.locator('[data-iori-action="settings-close"]').click();

    // Open acme-web folder and select fix/login-retry worktree
    await page.getByRole("button", { name: "Add folder", exact: true }).click();
    const picker = page.locator('[data-iori-view="folder-picker"]');
    await picker
      .getByRole("combobox", { name: "Folder path", exact: true })
      .or(
        picker.getByRole("searchbox", {
          name: "Search recent folders",
          exact: true,
        }),
      )
      .fill(repository);
    await page.locator('[data-iori-action="folder-open"]').click();
    await page.locator(`[data-iori-worktree-path="${loginWorktree}"]`).click();
    await expect(
      page.locator("[data-iori-current-worktree-path]"),
    ).toHaveAttribute("data-iori-current-worktree-path", loginWorktree);

    // Helper to send command to fake CLI over PTY and wait for ack file
    let stepSeq = 0;
    async function cliStep(terminalId, step, display) {
      const label = step.command
        ? `cmd:${step.command.slice(0, 2).join(" ")}`
        : Object.keys(step).join(",");
      if (!terminals.has(terminalId)) {
        terminals.set(
          terminalId,
          await host.client.terminal(terminalId, { claimSize: false }),
        );
      }
      const id = `step-${++stepSeq}`;
      const ackFile = join(ackDir, `${id}.json`);
      const input = JSON.stringify({ id, ...step });
      if (display) {
        // Sending input on a second PTY subscription would resize the
        // display to its own dimensions and invalidate hovered links.
        const textbox = display.getByRole("textbox");
        await textbox.pressSequentially(input);
        await textbox.press("Enter");
      } else {
        await terminals.get(terminalId).input(input + "\r");
      }
      const result = await waitUntil(
        `cliStep ${id} (${label})`,
        async () => {
          try {
            const content = await readFile(ackFile, "utf8");
            return JSON.parse(content);
          } catch {
            return null;
          }
        },
        15_000,
      );
      if (result && result.ok === false) {
        throw new Error(`cliStep ${id} (${label}) failed`);
      }
      return result;
    }

    async function capture(name, target = page) {
      const file = `${name}-${theme}.png`;
      await target.mouse.move(0, 0);
      await target.evaluate(() => document.fonts.ready);
      await assertNoForbiddenText(target, forbidden);
      const image = await target.screenshot({
        path: join(imagesDir, file),
        animations: "disabled",
      });
      const check = forbidden.length ? "passed" : "no configured values";
      console.log(
        `${file}  ${image.length.toLocaleString("en-US")} bytes  forbidden: ${check}`,
      );
    }

    async function openView(kind) {
      const tab = page.locator(`[data-iori-tab-kind="${kind}"]`);
      if (await tab.count()) {
        await tab.first().click();
        return;
      }
      await page
        .getByRole("button", { name: "New tab", exact: true })
        .first()
        .click();
      await page.locator(`[data-iori-action="workspace-open-${kind}"]`).click();
    }

    // Launch the team from the Start tab.
    await page
      .getByRole("button", { name: "New tab", exact: true })
      .first()
      .click();
    await page
      .locator('[data-iori-view="workspace-start"]')
      .locator(`[data-iori-team-id="${team.id}"]`)
      .click();
    const parentTab = page.locator('[data-iori-tab-cli="claude"]').first();
    await parentTab.waitFor({ state: "visible" });
    const parentId = (await parentTab.getAttribute("data-iori-tab-id")).replace(
      /^terminal:/u,
      "",
    );
    await page
      .locator(
        `[data-iori-view="terminal"][data-iori-terminal-id="${parentId}"][data-iori-stream-state="ready"]`,
      )
      .waitFor({ state: "visible" });

    await cliStep(parentId, { hook: "UserPromptSubmit", payload: {} });
    await cliStep(parentId, {
      command: ["plan", "goal", "--body", "Fix sign-in retries"],
    });
    const tasks = [
      "Reproduce the retry bug",
      "Fix the submit state",
      "Review error handling",
      "Verify the retry flow",
    ];
    for (const [index, title] of tasks.entries()) {
      await cliStep(parentId, {
        command: [
          "plan",
          "add",
          "--title",
          title,
          ...(index ? ["--after", String(index)] : []),
        ],
      });
    }
    await cliStep(parentId, {
      command: [
        "plan",
        "update",
        "1",
        "--state",
        "done",
        "--checkpoint",
        "Confirmed: failed sign-in leaves the button disabled",
      ],
    });
    await cliStep(parentId, {
      command: ["plan", "update", "2", "--state", "in_progress"],
    });
    await cliStep(parentId, {
      command: ["plan", "update", "3", "--state", "in_progress"],
    });

    for (const [role, title, plan, body] of [
      [
        "Worker",
        "Fix the form",
        "2",
        "Move the busy state reset to the finally block.",
      ],
      [
        "Reviewer",
        "Check errors",
        "3",
        "Review error handling and accessibility of the login form.",
      ],
    ]) {
      await cliStep(parentId, {
        command: [
          "delegate",
          "--role",
          role,
          "--difficulty",
          "low",
          "--title",
          title,
          "--worktree",
          "parent",
          "--plan",
          plan,
          "--body",
          body,
        ],
      });
    }

    const { worker, reviewer } = await waitUntil(
      "Worker and Reviewer spawned",
      async () => {
        const { children } = await host.client.request("teams.children", {
          cwd: loginWorktree,
        });
        const worker = children.find((c) => c.role === "Worker");
        const reviewer = children.find((c) => c.role === "Reviewer");
        return worker?.terminalId && reviewer?.terminalId
          ? { worker, reviewer }
          : null;
      },
      10_000,
    );

    // Worker makes the real file edit and stays Running with tokens
    await cliStep(worker.terminalId, {
      writeFile: { path: "src/LoginForm.tsx", content: fixedLoginForm },
    });
    const modified = new Date("2026-09-17T09:32:00Z");
    await utimes(join(loginWorktree, "src/LoginForm.tsx"), modified, modified);
    await cliStep(worker.terminalId, {
      tokens: { input: 18000, output: 900, cacheRead: 12000, reasoning: 200 },
    });
    await cliStep(worker.terminalId, { hook: "UserPromptSubmit", payload: {} });
    await cliStep(worker.terminalId, { render: "worker" });

    // Reviewer records tokens and reports
    await cliStep(reviewer.terminalId, {
      tokens: { input: 12000, output: 600, cacheRead: 7000, reasoning: 100 },
    });
    await cliStep(reviewer.terminalId, {
      command: [
        "report",
        "--body",
        "Review complete: keep the error message visible, restore the submit button in finally, and retain the email for retry.",
      ],
    });
    await cliStep(reviewer.terminalId, { hook: "Stop", payload: {} });
    const terminal = page.locator(
      `[data-iori-view="terminal"][data-iori-terminal-id="${parentId}"]`,
    );
    const src = page.locator('[data-iori-file="src"]');
    if (selected.has("files-markdown")) {
      // Follow a real line range link from the top left of the CLI.
      await parentTab.click();
      await cliStep(parentId, { render: "link" }, terminal);
      const screen = terminal.locator(".xterm-screen");
      await expect(terminal.getByRole("textbox")).toBeFocused();
      const position = { x: 90, y: 10 };
      await screen.hover({ position });
      await expect(screen).toHaveClass(/xterm-cursor-pointer/);
      await screen.click({ position });
      await page.locator('h2[data-iori-markdown-highlight="true"]').waitFor();
      await page
        .locator('[data-iori-file="docs/sign-in.md"] [data-iori-git-status]')
        .waitFor();
      await page.locator('[data-iori-part="file-info-bar"]').waitFor();
      const divider = page.getByRole("separator", { name: "List width" });
      for (let i = 0; i < 3; i++) await divider.press("ArrowRight");
      await src.click();
      await page
        .locator('[data-iori-file="src/LoginForm.tsx"] [data-iori-git-status]')
        .waitFor();
      await capture("files-markdown");
      await parentTab.click();
    }

    if (selected.has("hero")) {
      const filesTab = page.locator('[data-iori-tab-kind="files"]');
      const closeFiles = async () => {
        await filesTab.hover();
        await page
          .getByRole("button", { name: "Files Close", exact: true })
          .click();
      };
      if (await filesTab.count()) await closeFiles();
      const fullWidth = await terminal.getAttribute("data-iori-cols");
      await page
        .getByRole("button", { name: "Split right", exact: true })
        .click();
      await page.locator('[data-iori-action="workspace-open-files"]').click();
      if ((await src.getAttribute("aria-expanded")) === "false")
        await src.click();
      await page.locator('[data-iori-file="src/LoginForm.tsx"]').click();
      await page.locator('[data-iori-part="file-info-bar"]').waitFor();
      await parentTab.click();
      await expect(terminal).not.toHaveAttribute("data-iori-cols", fullWidth);
      await cliStep(parentId, { render: "hero" }, terminal);
      await page.getByRole("button", { name: /^Claude Code usage/ }).waitFor();
      await capture("hero");
      await closeFiles();
    }

    await cliStep(parentId, { hook: "Stop", payload: {} });
    if (selected.has("team-board") || selected.has("worktrees-git")) {
      await page.setViewportSize({ width: 1440, height: 800 });
    }
    if (selected.has("team-board")) {
      await openView("board");
      await page.locator('[data-iori-plan-task="4"]').waitFor();
      const row = (child) =>
        page.locator(`[data-iori-board-agent="${child.id}"]`);
      await expect(row(worker)).toContainText(/Running.*\+\d+.*tokens/u);
      await expect(row(reviewer)).toContainText(/Reported.*tokens/u);
      await capture("team-board");
    }

    if (selected.has("worktrees-git")) {
      await openView("git");
      await page
        .locator(
          '[data-iori-action="git-change-select"][data-path="src/LoginForm.tsx"]',
        )
        .click();
      const changed = page
        .locator('[data-iori-scroll="git-diff"] [data-iori-new-line]')
        .filter({ hasText: "finally" });
      await changed.hover();
      await changed.locator('[data-iori-action="diff-add-comment"]').click();
      await page
        .locator('[data-iori-field="diff-comment-input"]')
        .fill("Can we test a failed request followed by a successful retry?");
      await page.locator('[data-iori-action="diff-comment-save"]').click();
      await page.locator('[data-iori-part="diff-comments-bar"]').waitFor();
      await page
        .locator('[data-iori-action="git-expand-context"]')
        .first()
        .click();
      await capture("worktrees-git");
    }

    const mobile =
      selected.has("mobile-attention") || selected.has("mobile-terminal");
    const admin = selected.has("records") || selected.has("automations");
    if (!admin && !mobile) return;
    await cliStep(worker.terminalId, {
      command: [
        "report",
        "--body",
        "Fixed: the submit button is restored in finally after failed sign-in.",
      ],
    });
    await cliStep(worker.terminalId, { hook: "Stop", payload: {} });
    await cliStep(parentId, {
      command: [
        "finish",
        worker.id,
        "--decision",
        "accept",
        "--reason",
        "The fix and review are complete.",
        "--worktree",
        "keep",
      ],
    });
    if (admin)
      await page
        .getByRole("button", { name: "AI Agents/Teams", exact: true })
        .click();
    if (selected.has("records")) {
      await page.setViewportSize({ width: 1600, height: 1200 });
      await page.getByRole("button", { name: "Records", exact: true }).click();
      await page
        .locator("[data-iori-record-candidate]")
        .first()
        .waitFor({ state: "visible" });
      await page.getByRole("combobox", { name: "X axis", exact: true }).click();
      await page.getByRole("option", { name: "Tokens", exact: true }).click();
      await capture("records");
    }

    if (selected.has("automations")) {
      await host.client.request("automation.save", {
        definition: {
          name: "Morning maintenance",
          instruction:
            "Review recent changes and triage open issues. Run the project checks, fix any regressions, and summarize the results.",
          cwd: "/workspace/acme-web",
          target: { kind: "team", teamId: team.id },
          schedule: { kind: "daily", time: "09:00" },
          missed: "skip",
          issue: { label: "agent-ready" },
          enabled: false,
        },
      });
      await page.setViewportSize({ width: 1520, height: 1270 });
      await page
        .getByRole("button", { name: "Automations", exact: true })
        .click();
      await page
        .locator("[data-iori-automation-id]")
        .filter({ hasText: "Morning maintenance" })
        .click();
      await page
        .locator('[data-iori-field="automation-issue-label"]')
        .waitFor();
      await capture("automations");
    }

    if (!mobile) return;
    await page.locator(`[data-iori-terminal-row="${parentId}"]`).click();
    // Reviewer asks a question (shows Question 1 in Boards on Mobile Attention)
    await cliStep(reviewer.terminalId, {
      command: [
        "ask",
        "--body",
        "Should a failed sign-in keep the email address so the user can retry?",
      ],
    });
    // Parent waits for Bash approval
    await cliStep(parentId, {
      hook: "PermissionRequest",
      payload: {
        tool_name: "Bash",
        tool_input: {
          command: "npm test -- LoginForm",
          description: "Check the login form regression tests",
        },
      },
    });
    // The separate conversation supplies the question alongside the approval.
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .locator('[data-iori-view="workspace-start"] [data-iori-cli-id="claude"]')
      .click();
    const direct = page.locator(
      `[data-iori-view="terminal"][data-iori-displayed="true"][data-iori-stream-state="ready"]:not([data-iori-terminal-id="${parentId}"])`,
    );
    await direct.waitFor();
    const directId = await direct.getAttribute("data-iori-terminal-id");
    await cliStep(directId, {
      hook: "PreToolUse",
      payload: {
        tool_name: "AskUserQuestion",
        tool_input: {
          questions: [
            {
              question: "Should a failed sign-in keep the email address?",
              header: "Retry behavior",
            },
          ],
        },
      },
    });

    // Open a real mobile context (touch + mobile UA, 390x844) so the mobile key bar renders
    const storageState = await context.storageState();
    await context.close();
    const mobileContext = await browser.newContext({
      ...devices["Pixel 7"],
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
      locale: "en-US",
      colorScheme: theme,
      reducedMotion: "reduce",
      storageState,
    });
    const mobilePage = await mobileContext.newPage();
    mobilePage.setDefaultTimeout(20_000);
    await mobilePage.goto(web.url);

    // Navigate to mobile Home (Attention) view
    const openSidebarBtn = mobilePage.getByRole("button", {
      name: "Open sidebar",
      exact: true,
    });
    await openSidebarBtn.waitFor({ state: "visible" });
    const mobileHome = mobilePage.locator('[data-iori-view="mobile-home"]');
    if (!(await mobileHome.isVisible().catch(() => false))) {
      await openSidebarBtn.tap();
      await mobilePage.getByRole("button", { name: "Home", exact: true }).tap();
    }
    await mobileHome
      .locator(`[data-iori-attention-terminal="${parentId}"]`)
      .waitFor({ state: "visible" });
    await mobileHome
      .locator(`[data-iori-attention-terminal="${directId}"]`)
      .waitFor({ state: "visible" });
    if (selected.has("mobile-attention"))
      await capture("mobile-attention", mobilePage);

    if (selected.has("mobile-terminal")) {
      // Open parent terminal from Attention and render mobile approval screen with key bar
      await mobileHome
        .locator(`[data-iori-attention-terminal="${parentId}"]`)
        .tap();
      await mobilePage
        .locator(
          `[data-iori-view="terminal"][data-iori-terminal-id="${parentId}"][data-iori-displayed="true"][data-iori-stream-state="ready"]`,
        )
        .waitFor({ state: "visible" });
      await mobilePage.locator("[data-iori-key]").first().waitFor();
      const mobileTerminal = mobilePage.locator(
        `[data-iori-view="terminal"][data-iori-terminal-id="${parentId}"]`,
      );
      await terminals
        .get(parentId)
        .resize(
          Number(await mobileTerminal.getAttribute("data-iori-cols")),
          Number(await mobileTerminal.getAttribute("data-iori-rows")),
        );
      await cliStep(parentId, { render: "approval" });
      await capture("mobile-terminal", mobilePage);
    }
    await mobileContext.close();
  } finally {
    for (const term of terminals.values()) {
      await term.close?.().catch(() => {});
    }
    await browser?.close().catch(() => {});
    await web?.close().catch(() => {});
    for (const cleanup of cleanups.reverse()) {
      await cleanup().catch(() => {});
    }
  }
}

const forbidden = await loadForbiddenValues();

for (const theme of themes) {
  console.log(`\n=== Capturing ${theme} theme ===`);
  await runTheme(theme, forbidden);
}
console.log("\nAll requested README screenshots captured successfully.");
