import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium, devices, expect } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { closeSidebar, openSidebar } from "../../e2e/connection/scenario.mjs";
import { ui } from "../ui.mjs";
import { openWorkspaceView } from "../workspace/interaction.mjs";
import { inviteToText, limitKey } from "../../packages/protocol/src/index.ts";
import { linkGit, writeFakeCli } from "../host/environment.mjs";
import { startHostTest } from "../host/process.mjs";
import { chromiumExecutable } from "../web/browser.mjs";
import { startWeb } from "../web/dev.mjs";
import { clientTerminal } from "./terminals.mjs";

os.hostname = () => "workstation";
syncBuiltinESMExports();

const root = resolve(import.meta.dirname, "../..");
const imagesDir = join(root, "docs/images");
const fakeCli = new URL("./fake-cli.mjs", import.meta.url).href;
const hostnameHook = new URL("./hostname.mjs", import.meta.url).href;
const exampleProjects = "/home/alex/projects";

const gettingStarted = [
  "getting-started-setup",
  "getting-started-folder",
  "getting-started-start",
  "getting-started-invite",
];
const scenes = [
  "hero-pc",
  "hero-mobile",
  "team-board",
  "team-quota",
  "web-preview-share",
  "workspace-split",
  ...gettingStarted,
];
const { values } = parseArgs({
  options: {
    only: { type: "string" },
    theme: { type: "string" },
    locale: { type: "string" },
  },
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
const guideLocales =
  values.locale === undefined ? ["en", "ja"] : values.locale.split(",");
assert.ok(
  guideLocales.every((locale) => ["en", "ja"].includes(locale)),
  "--locale expects en and/or ja",
);

const initialApp = `import React from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

function Settings() {
  return (
    <main>
      <h1>Settings</h1>
      <section>
        <h2>Appearance</h2>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<Settings />);
history.replaceState(null, "", "/settings");
`;

const updatedApp = initialApp
  .replace(
    "  return (",
    `  const [dark, setDark] = React.useState(false);
  return (`,
  )
  .replace("<main>", '<main className={dark ? "dark" : ""}>')
  .replace(
    "      </section>",
    `        <label>
          Dark mode
          <input type="checkbox" role="switch"
            checked={dark}
            onChange={() => setDark(!dark)} />
        </label>
      </section>`,
  );

const initialStyle = `body { margin: 0; font-family: system-ui, sans-serif; }
main { min-height: 100vh; display: grid; align-content: center;
  background: #f6f8fc; color: #182237; }
h1, section { width: min(32rem, 85vw); margin: 0 auto; }
h1 { font-size: 2rem; margin-bottom: 1.25rem; }
section { box-sizing: border-box; border: 1px solid #d5dce8;
  background: white; border-radius: 1rem; padding: 1.5rem 2rem; }
h2 { margin: 0; font-size: 1.375rem; }
`;

const updatedStyle =
  initialStyle +
  `main.dark { color-scheme: dark; background: #101725; color: #f4f7ff; }
.dark section { background: #1b2538; border-color: #36435a; }
label { display: flex; align-items: center; justify-content: space-between;
  border-top: 1px solid #8392ab55; padding-top: 1.25rem;
  margin-top: 1.25rem; font-size: 1.125rem; cursor: pointer; }
input { appearance: none; cursor: pointer; margin: 0; background: #64748b;
  border-radius: 1rem; padding: 4px; width: 52px; }
input::before { content: ""; display: block; width: 22px; height: 22px;
  background: white; border-radius: 50%; }
input:checked { background: #417aff; }
input:checked::before { transform: translateX(22px); }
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

async function prepareSampleRepository(projectsDir, guide) {
  const repository = join(projectsDir, "acme-web");
  const worktree = join(projectsDir, "dark-mode");
  await mkdir(join(repository, "src"), { recursive: true });
  await writeFile(join(repository, "src/App.jsx"), initialApp);
  await writeFile(join(repository, "src/style.css"), initialStyle);
  await writeFile(
    join(repository, "index.html"),
    '<!doctype html><html lang="en"><title>acme-web</title><div id="root"></div><script type="module" src="/src/App.jsx"></script></html>',
  );
  await writeFile(join(repository, ".gitignore"), "node_modules/\ndist/\n");
  await writeFile(
    join(repository, "package.json"),
    JSON.stringify({
      name: "acme-web",
      private: true,
      type: "module",
      scripts: { dev: "vite", build: "vite build" },
    }),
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
  git(repository, "commit", "-m", "Add settings");
  if (!guide)
    git(repository, "worktree", "add", "-b", "feat/dark-mode", worktree);
  return { repository, worktree };
}

// Run the edited React app from the very same worktree as the parent.
// Use the Client's installed dependencies without an npm install.
async function startSample(worktree) {
  const client = join(root, "apps/client");
  const requireClient = createRequire(join(client, "package.json"));
  const { createServer } = await import(
    pathToFileURL(requireClient.resolve("vite"))
  );
  await mkdir(join(worktree, "node_modules"));
  for (const dep of ["react", "react-dom"])
    await symlink(
      join(client, "node_modules", dep),
      join(worktree, "node_modules", dep),
      "junction",
    );
  const server = await createServer({
    root: worktree,
    configFile: false,
    server: {
      host: "127.0.0.1",
      port: Number(process.env.IORI_PORT) + 1 || 0,
      strictPort: true,
    },
  });
  await server.listen();
  return server;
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
    ({ values, terminalText }) => {
      const normalize = (v) => v.toLowerCase().replace(/\s+/gu, "");
      let text = document.body.innerText;
      for (const el of document.querySelectorAll("input,textarea")) {
        if (el.checkVisibility()) text += "\n" + el.value;
      }
      text += "\n" + terminalText;
      const normalized = normalize(text);
      for (const value of values) {
        const n = normalize(value);
        if (n && normalized.includes(n)) return true;
      }
      return false;
    },
    {
      values: [...forbidden, "/root/projects"],
      terminalText: (await clientTerminal(page)).text,
    },
  );
  assert.equal(found, false, "Forbidden value appeared on screen");
}

// Web Preview streams require iori-web, as in browser-preview.spec.ts.
// Build it with the embed-web feature following DEVELOPMENT.md.
async function startSelfHostedWeb(dataRoot, t) {
  const binary = resolve(
    process.env.CARGO_TARGET_DIR ?? join(root, "apps/web/target"),
    "debug",
    process.platform === "win32" ? "iori-web.exe" : "iori-web",
  );
  const data = ["--data-dir", join(dataRoot, "web")];
  const listen = `127.0.0.1:${Number(process.env.IORI_PORT) || 1420}`;
  const url = "http://" + listen;
  execFileSync(binary, [
    "config",
    "set",
    "--listen",
    listen,
    "--public-url",
    url,
    ...data,
  ]);
  const server = spawn(binary, ["serve", ...data], { stdio: "ignore" });
  const closed = once(server, "exit");
  t.after(async () => {
    server.kill("SIGINT");
    await closed;
  });
  await expect
    .poll(async () => {
      const session = await fetch(url + "/api/session").catch(() => undefined);
      return session?.ok ? session.json() : undefined;
    })
    .toMatchObject({ authenticated: false });
  const [, invitation] = execFileSync(binary, ["invite", ...data], {
    encoding: "utf8",
  })
    .trim()
    .split(/\r?\n/);
  return { url, invitation };
}

async function runTheme(theme, forbidden, selected, locale = "en") {
  const split = selected.has("workspace-split");
  const guide = gettingStarted.some((name) => selected.has(name));
  const ja = locale === "ja";
  const label = (enText, jaText) => (ja ? jaText : enText);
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
        for (const name of ["claude", "codex", "pi"]) {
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
    const { repository, worktree } = await prepareSampleRepository(
      projectsDir,
      guide,
    );

    const candidate = (id, cli, model) => ({
      id,
      cli,
      model,
      tools: [],
      minimum: "",
    });
    const claude = (id) => candidate(id, "claude", "sonnet");
    const { saved: team } = await host.client.request("teams.create", {
      definition: {
        name: "Web team",
        description: "Small changes, independent review",
        parent: claude("parent"),
        instruction:
          "Delegate implementation to Worker and independent review to Reviewer.",
        roles: ["Worker", "Reviewer"].map((name) => ({
          id: name.toLowerCase(),
          name,
          when:
            name === "Worker"
              ? "Implement changes to acme-web"
              : "Review correctness and accessibility",
          limit: "",
          reuse: true,
          split: false,
          instruction: "Work on the settings page and report with iori report.",
          request: "Follow the parent request.",
          report: "Changes, verification, remaining risks.",
          candidates: {
            low: [],
            medium: [
              name === "Worker"
                ? candidate("codex", "codex", split ? "" : "gpt-6-luna")
                : claude("claude"),
            ],
            high: [],
          },
        })),
      },
    });
    await host.client.request("teams.settings", {
      defaultTeam: team.id,
      limits: { [limitKey("codex", "usage", "")]: "1" },
    });

    const { invite } = await host.client.request("invite.create");
    const inviteText = inviteToText(invite);

    web = selected.has("web-preview-share")
      ? await startSelfHostedWeb(host.dataRoot, t)
      : await startWeb({
          storageRoot: join(host.dataRoot, "client"),
          port: Number(process.env.IORI_PORT) || 0,
          transformResponse(method, json) {
            if (method !== "invite.create") return json;
            // Both the QR image and invitation text encode the Host's IPs.
            const response = JSON.parse(json);
            if (response.ok)
              response.result.invite.addresses = ["192.0.2.1:49171"];
            return JSON.stringify(response);
          },
        });
    const executablePath = await chromiumExecutable(chromium);
    if (selected.has("web-preview-share")) {
      const browserPath = join(host.dataRoot, "bin", "chromium");
      await symlink(executablePath, browserPath);
      const installed = await host.client.request("browserPreview.install", {
        source: "system",
        browserPath,
      });
      if (installed.diagnostics?.canAllowNoSandbox)
        await host.client.request("browserPreview.setAllowNoSandbox", {
          allow: true,
        });
    }
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--force-device-scale-factor=2"],
    });
    const context = await browser.newContext({
      viewport: guide
        ? { width: 1040, height: 680 }
        : split
          ? { width: 1920, height: 1080 }
          : { width: 1120, height: 740 },
      deviceScaleFactor: 2,
      timezoneId: ja ? "Asia/Tokyo" : "UTC",
      reducedMotion: "reduce",
      locale: ja ? "ja-JP" : "en-US",
      colorScheme: theme,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    if (guide) {
      // Supply desktop capabilities and map the example path to the
      // temporary repository at the browser's native bridge boundary.
      await page.routeWebSocket("**/bridge/*", (socket) => {
        const bridge = socket.connectToServer();
        let initial;
        socket.onMessage((message) => {
          const request = JSON.parse(String(message));
          if (request.command === "native_initial_state") initial = request.id;
          if (request.command === "native_host_setup_status") {
            socket.send(
              JSON.stringify({ id: request.id, result: { installed: false } }),
            );
            return;
          }
          if (request.command === "native_request") {
            const envelope = JSON.parse(request.args.json);
            if (
              ["folders.browse", "folders.open"].includes(envelope.method) &&
              envelope.params.path?.startsWith(exampleProjects + "/")
            ) {
              envelope.params.path = envelope.params.path.replace(
                exampleProjects,
                projectsDir,
              );
              request.args.json = JSON.stringify(envelope);
            }
          }
          bridge.send(JSON.stringify(request));
        });
        bridge.onMessage((message) => {
          const reply = JSON.parse(String(message));
          if (reply.id === initial && reply.result) {
            reply.result.canSetupHost = true;
            reply.result.deviceName = "workstation";
            socket.send(JSON.stringify(reply));
          } else socket.send(message);
        });
      });
    }
    await page.goto(web.invitation ?? web.url);
    if (web.invitation) {
      await page.getByLabel("Device name").fill("Desk");
      await page.getByRole("button", { name: "Register", exact: true }).click();
      await page
        .getByRole("heading", { name: "Register this browser" })
        .waitFor({ state: "hidden" });
    }

    // Pair the isolated client through the invitation flow.
    const connectBtn = page.getByRole("button", {
      name: label("Connect with an invitation", "招待で接続する"),
      exact: true,
    });
    if (guide) {
      await connectBtn.waitFor();
      if (selected.has("getting-started-setup")) {
        await capture("getting-started-setup");
        if (selected.size === 1) return;
      }
      await connectBtn.click();
    } else if (await connectBtn.isVisible().catch(() => false)) {
      await connectBtn.click();
    }
    await page
      .getByRole("textbox", {
        name: web.invitation
          ? label("Host invitation code", "Hostの招待コード")
          : label("Invitation", "招待コード"),
        exact: true,
      })
      .fill(inviteText);
    await page
      .getByRole("button", { name: label("Continue", "次へ"), exact: true })
      .click();
    await page
      .getByRole("button", { name: label("Register", "登録する"), exact: true })
      .click();
    await page
      .getByRole("button", {
        name: label("Add folder", "フォルダーを追加"),
        exact: true,
      })
      .waitFor({ state: "visible" });

    // Set Display language and theme=dark/light
    await page
      .getByRole("button", { name: label("Settings", "設定"), exact: true })
      .click();
    await page.locator('[data-iori-action="settings-display"]').click();
    await page.locator('[data-iori-action="display-language"]').click();
    await page.locator(`[data-iori-option="language-${locale}"]`).click();
    await page.locator('[data-iori-action="display-theme"]').click();
    await page.locator(`[data-iori-option="theme-${theme}"]`).click();
    async function setTerminalSize(size) {
      await page.locator('[data-iori-action="terminal-text-size"]').click();
      await page.locator(`[data-iori-option="terminal-size-${size}"]`).click();
    }
    if (selected.has("hero-pc") || split) await setTerminalSize(20);
    await page.locator('[data-iori-action="settings-close"]').click();

    // Open acme-web from the sidebar.
    await page
      .getByRole("button", {
        name: label("Add folder", "フォルダーを追加"),
        exact: true,
      })
      .click();
    const picker = page.locator('[data-iori-view="folder-picker"]');
    await picker.getByRole("tab", { name: label("Browse", "参照") }).click();
    const path = picker.getByRole("combobox", {
      name: label("Folder path", "フォルダーのパス"),
    });
    await path.fill(guide ? exampleProjects + "/acme-web" : repository);
    if (selected.has("getting-started-folder")) {
      await picker.locator(`[data-iori-folder-path="${repository}"]`).waitFor();
      await capture("getting-started-folder");
    }
    await page.locator('[data-iori-action="folder-open"]').click();
    if (guide) {
      const start = page.locator('[data-iori-view="workspace-start"]');
      await start.locator(`[data-iori-team-id="${team.id}"]`).waitFor();
      if (selected.has("getting-started-start")) {
        await start.locator('[data-iori-cli-id="pi"]').waitFor();
        await capture("getting-started-start");
      }
      if (selected.has("getting-started-invite")) {
        await page.setViewportSize({ width: 1040, height: 760 });
        await page.locator('[data-iori-action="host-settings-open"]').click();
        await page
          .getByRole("button", { name: label("Contents", "目次") })
          .click();
        await page
          .getByRole("menuitem", { name: label("Devices", "デバイス") })
          .click();
        // Only the PC should be registered when inviting the second device.
        const controller = page
          .locator('[data-iori-row="device"]')
          .filter({ hasText: "Host E2E" });
        await controller.locator('[data-iori-action="revoke-device"]').click();
        await page.locator('[data-iori-action="confirm-revoke"]').click();
        await page.locator('[data-iori-action="invite"]').click();
        await page.locator('[data-iori-view="invitation"] img').waitFor();
        // Drag the textarea's resize grip to show the full invitation.
        const box = await page
          .locator('[data-iori-field="issued-invitation"]')
          .boundingBox();
        await page.mouse.move(box.x + box.width - 5, box.y + box.height - 5);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width - 5, box.y + 190);
        await page.mouse.up();
        await capture("getting-started-invite");
      }
      return;
    }
    await page.locator(`[data-iori-worktree-path="${worktree}"]`).click();
    await expect(
      page.locator("[data-iori-current-worktree-path]"),
    ).toHaveAttribute("data-iori-current-worktree-path", worktree);

    // Helper to send command to fake CLI over PTY and wait for ack file
    let stepSeq = 0;
    async function cliStep(terminalId, step) {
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
      await terminals.get(terminalId).input(input + "\r");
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

    async function capture(name, target = page, clip) {
      const file = `${name}${ja ? "-ja" : ""}-${theme}.png`;
      await target.mouse.move(0, 0);
      await target.evaluate(() => document.fonts.ready);
      await assertNoForbiddenText(target, forbidden);
      const image = await target.screenshot({
        path: join(imagesDir, file),
        animations: "disabled",
        clip,
      });
      const check = forbidden.length ? "passed" : "no configured values";
      console.log(
        `${file}  ${image.length.toLocaleString("en-US")} bytes  forbidden: ${check}`,
      );
    }

    const screen = ui((script) => page.evaluate(script));
    const handle = await page
      .getByRole("separator", { name: "Resize sidebar" })
      .boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 50);
    await page.mouse.down();
    await page.mouse.move(split ? 254 : 240, handle.y + 50, { steps: 16 });
    await page.mouse.up();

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

    const parent = (...command) => cliStep(parentId, { command });
    await cliStep(parentId, { hook: "UserPromptSubmit" });
    const goal = split ? "Dark mode" : "Add a dark mode toggle to settings";
    await parent("plan", "goal", "--body", goal);

    const tasks = [
      [
        "Worker",
        split ? "Toggle" : "Implement the dark mode toggle",
        "Added a switch to Appearance and a dark theme.",
      ],
      [
        "Reviewer",
        split ? "Focus" : "Review keyboard access and contrast",
        "The switch works with the keyboard in both themes.",
      ],
    ];
    if (selected.has("team-board") || split) {
      for (const title of [
        ...tasks.map(([, title]) => title),
        "Accept the changes",
      ])
        await parent("plan", "add", "--title", title);
      for (const [index, [role, title, report]] of tasks.entries()) {
        const plan = String(index + 1);
        await parent(
          "delegate",
          "--role",
          role,
          "--difficulty",
          "medium",
          "--title",
          title,
          "--worktree",
          "parent",
          "--plan",
          plan,
          "--body",
          title,
        );
        const child = await waitUntil(
          role,
          async () => {
            const { children } = await host.client.request("teams.children", {
              cwd: worktree,
            });
            return children.find((c) => c.role === role && c.terminalId);
          },
          10_000,
        );
        const step = (action) => cliStep(child.terminalId, action);
        await step({ hook: "UserPromptSubmit" });
        // Show the completed implementation alongside the review in progress.
        if (split && role === "Reviewer") break;
        if (role === "Worker") {
          await step({
            writeFile: {
              path: "src/App.jsx",
              content: split
                ? updatedApp.replace(".render(", "\n  .render(")
                : updatedApp,
            },
          });
          await step({
            writeFile: { path: "src/style.css", content: updatedStyle },
          });
        }
        await step({
          tokens:
            role === "Worker"
              ? { input: 18000, output: 900, cacheRead: 12000, reasoning: 200 }
              : { input: 12000, output: 600, cacheRead: 7000 },
        });
        await step({ command: ["report", "--body", report] });
        await step({ hook: "Stop" });
        await parent(
          "finish",
          child.id,
          "--decision",
          "accept",
          "--reason",
          split ? "OK" : report,
          "--worktree",
          "keep",
        );
        await parent(
          "plan",
          "update",
          plan,
          "--state",
          "done",
          "--checkpoint",
          report,
        );
      }
      if (!split)
        await parent(
          "plan",
          "update",
          "3",
          "--state",
          "done",
          "--checkpoint",
          "Ready for the production build.",
        );
    } else {
      await writeFile(join(worktree, "src/App.jsx"), updatedApp);
      await writeFile(join(worktree, "src/style.css"), updatedStyle);
    }

    if (selected.has("hero-pc") || selected.has("hero-mobile") || split) {
      await cliStep(parentId, {
        hook: "PermissionRequest",
        payload: {
          tool_name: "Bash",
          tool_input: {
            command: "npm run build",
            description: "Build acme-web",
          },
        },
      });
      await page.getByRole("button", { name: /^Claude Code usage/ }).waitFor();
      await page.locator('[data-iori-attention-count="1"]').waitFor();
      const renderApproval = async (target) => {
        const terminal = target.locator(
          `[data-iori-view="terminal"][data-iori-terminal-id="${parentId}"][data-iori-displayed="true"][data-iori-stream-state="ready"]`,
        );
        await terminal.waitFor();
        await terminals
          .get(parentId)
          .resize(
            Number(await terminal.getAttribute("data-iori-cols")),
            Number(await terminal.getAttribute("data-iori-rows")),
          );
        await cliStep(parentId, { render: "approval" });
      };
      if (split) {
        await page.locator('[data-iori-action="children-ended"]').click();
        for (const name of ["Git Close", "Board Close"])
          await page.getByRole("button", { name, exact: true }).click();
        await page
          .locator('[data-iori-action="workspace-split-right"]')
          .click();
        await page.locator('[data-iori-action="workspace-open-files"]').click();
        await page.getByRole("treeitem", { name: "src" }).click();
        await page.getByRole("treeitem", { name: "App.jsx" }).click();
        await page.locator('[data-iori-part="file-info-bar"]').waitFor();
        await page
          .locator('[data-iori-action="workspace-split-below"]')
          .last()
          .click();
        await page.locator('[data-iori-action="workspace-open-board"]').click();
        await page.locator('[data-iori-action="board-finished"]').click();
        await parentTab.click();
        await renderApproval(page);
        await capture("workspace-split");
        return;
      }
      if (selected.has("hero-pc")) {
        await renderApproval(page);
        await capture("hero-pc");
      }
      if (selected.has("hero-mobile")) {
        await page
          .getByRole("button", { name: "Settings", exact: true })
          .click();
        await page.locator('[data-iori-action="settings-display"]').click();
        await setTerminalSize(14);
        await page.locator('[data-iori-action="settings-close"]').click();
        const mobile = await browser.newContext({
          ...devices["Pixel 7"],
          viewport: { width: 390, height: 700 },
          deviceScaleFactor: 2,
          locale: "en-US",
          colorScheme: theme,
          reducedMotion: "reduce",
          storageState: await context.storageState(),
        });
        const phone = await mobile.newPage();
        await phone.goto(web.url);
        await phone
          .locator(
            `[data-iori-view="mobile-list"] [data-iori-attention-terminal="${parentId}"]`,
          )
          .tap();
        await phone.locator("[data-iori-key]").first().waitFor();
        await renderApproval(phone);
        await capture("hero-mobile", phone);
        await mobile.close();
      }
      await cliStep(parentId, { hook: "UserPromptSubmit" });
    }

    if (selected.has("team-board") || selected.has("web-preview-share"))
      await closeSidebar(screen);
    if (selected.has("team-board")) {
      await page.setViewportSize({ width: 1160, height: 638 });
      for (let step = 0; step < 3; step++)
        await page.keyboard.press("Control+Equal");
      await openWorkspaceView(screen, "board");
      await page.locator('[data-iori-plan-task="3"]').waitFor();
      await page.locator('[data-iori-action="board-finished"]').click();
      await capture("team-board");
      await page.keyboard.press("Control+0");
    }

    if (selected.has("web-preview-share")) {
      await page.setViewportSize({ width: 960, height: 540 });
      const app = await startSample(worktree);
      t.after(() => app.close());
      await openWorkspaceView(screen, "preview");
      const address = page.getByRole("textbox", { name: "URL or port number" });
      await address.fill(`http://localhost:${app.httpServer.address().port}`);
      await address.press("Enter");
      await expect(
        page.getByRole("textbox", { name: "URL", exact: true }),
      ).toHaveValue(/\/settings$/u);
      if (theme === "dark") {
        const canvas = page.locator('canvas[aria-label="Web Preview"]');
        const { width, height } = await canvas.boundingBox();
        // Click the label below the Appearance heading.
        await canvas.click({ position: { x: width / 2, y: height / 2 + 60 } });
      }
      await page.getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("menuitem", { name: "Share with Agent…" }).click();
      const dialog = page.getByRole("dialog", {
        name: "Share this tab with an Agent?",
      });
      await dialog.getByRole("radio", { name: "View only" }).check();
      await dialog.getByRole("button", { name: "Share", exact: true }).click();
      const stop = page.getByRole("button", { name: "Stop sharing" });
      await stop.waitFor();
      await capture("web-preview-share");
      await stop.click();
    }

    if (selected.has("team-quota")) {
      const worker = team.roles.find((role) => role.name === "Worker");
      worker.candidates.medium = [
        { ...candidate("pi", "pi", "openai-codex/gpt-6-luna"), minimum: "10" },
        { ...claude("fallback"), minimum: "10" },
      ];
      await host.client.request("teams.save", {
        teamId: team.id,
        baseVersion: team.version,
        definition: team,
      });
      await page.setViewportSize({ width: 1280, height: 600 });
      await openSidebar(screen);
      await page
        .getByRole("button", { name: "AI Agents/Teams", exact: true })
        .click();
      await page
        .locator(`.team-tree-team[data-iori-team-id="${team.id}"]`)
        .click();
      await page.getByRole("button", { name: "Worker", exact: true }).click();
      await page
        .getByRole("button", { name: /View Host limits/ })
        .first()
        .waitFor();
      const candidates = page.getByRole("region", { name: "Candidates" });
      await candidates.evaluate((section) =>
        section.scrollIntoView({ block: "start" }),
      );
      const region = await candidates.boundingBox();
      await capture("team-quota", page, {
        x: region.x - 24,
        y: 0,
        width: page.viewportSize().width - (region.x - 24),
        height: region.y + region.height + 12,
      });
    }
  } finally {
    for (const term of terminals.values()) {
      await term.close?.().catch(() => {});
    }
    await browser?.close().catch(() => {});
    await web?.close?.().catch(() => {});
    for (const cleanup of cleanups.reverse()) {
      await cleanup().catch(() => {});
    }
  }
}

const forbidden = await loadForbiddenValues();
// Keep the in-progress review and split layout isolated from the other scenes.
const captureSplit = selected.delete("workspace-split");
// First-run desktop choices are unavailable in the self-hosted Web UI.
const guideScenes = new Set(
  gettingStarted.filter((name) => selected.delete(name)),
);

for (const theme of themes) {
  console.log(`\n=== Capturing ${theme} theme ===`);
  if (selected.size) await runTheme(theme, forbidden, selected, "en");
  if (guideScenes.size) {
    for (const locale of guideLocales)
      await runTheme(theme, forbidden, guideScenes, locale);
  }
  if (captureSplit)
    await runTheme(theme, forbidden, new Set(["workspace-split"]), "en");
}
console.log("\nAll requested README screenshots captured successfully.");
