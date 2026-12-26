import assert from "node:assert/strict";
import {
  symlink,
  mkdtemp,
  mkdir,
  rm,
  writeFile,
  readFile,
  access,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  test as base,
  expect as playwrightExpect,
  openFolder,
  registerWebHost,
  visibleTerminal,
  terminalId,
} from "../../e2e/ui/fixtures/test.ts";
import { launch } from "../../e2e/ui/fixtures/journeys.ts";
import { stopCliProcesses } from "../cli/home.mjs";
import { registerCleanup } from "../lifecycle.mjs";
import { createHome, ownerConfigHashes } from "./home.mjs";
import { createSample, startSample, instruction, prompt } from "./sample.mjs";
import { captureScenes } from "./capture.mjs";
import { openRightView, splitBoard } from "./layout.mjs";
import { clientTerminal } from "./terminals.mjs";
import { chromium, type Locator, type Browser } from "@playwright/test";

const output = process.env.IORI_DEMO_OUTPUT!;
const expect = playwrightExpect.configure({ timeout: 0 });
type Home = Awaited<ReturnType<typeof createHome>>;
const test = base.extend<{ demo: Home & { url: string } }>({
  demo: async ({}, use) => {
    const root = await mkdtemp(join(tmpdir(), "iori-demo-"));
    const before = await ownerConfigHashes();
    const home = await createHome(root);
    try {
      await createSample(home.folder);
      const server = await startSample(home.folder);
      try {
        await use({ ...home, url: server.url });
      } finally {
        await server.stop();
      }
    } finally {
      await stopCliProcesses(home.home);
      assert.deepEqual(
        await ownerConfigHashes(),
        before,
        "Owner settings must remain unchanged",
      );
      await writeFile(
        join(output, "isolation.json"),
        JSON.stringify(
          { ownerConfigUnchanged: true, isolatedHome: home.home },
          null,
          2,
        ),
      );
      await rm(root, { recursive: true, force: true });
    }
  },
  hostEnvironment: async ({ demo }, use) => {
    await use(demo.environment);
  },
});
test.use({ selfHostedWeb: true });

test("README: real implementation, sequential review, acceptance and preview", async ({
  page,
  browser,
  app,
  demo,
}) => {
  await mkdir(output, { recursive: true });
  await demo.trust([demo.folder, dirname(app.folder), join(demo.home, ".tmp")]);
  const candidate = (cli: string) => ({
    id: cli,
    cli,
    model: cli === "claude" ? "claude-opus-5-5" : "gpt-6.1-sol",
    permission: cli === "claude" ? "default" : "on-request",
    ...(cli === "codex" ? { sandbox: "workspace-write" } : {}),
    tools: [],
    minimum: "",
  });
  const team = await app.request("teams.create", {
    definition: {
      name: "Web development",
      description: "",
      instruction,
      parent: { ...candidate("claude"), id: "parent" },
      roles: [
        { id: "worker", name: "Worker", cli: "codex" },
        { id: "reviewer", name: "Reviewer", cli: "claude" },
      ].map(({ id, name, cli }) => ({
        id,
        name,
        when: "",
        limit: "",
        reuse: true,
        split: false,
        instruction:
          "Use concise English. Do the requested work, then report to the parent with iori report.",
        request: "",
        report: "",
        candidates: { high: [], medium: [candidate(cli)], low: [] },
      })),
    },
  });
  await app.request("teams.settings", {
    defaultTeam: team.saved.id,
    limits: {},
  });
  await app.request("cli.arguments.set", {
    cliId: "codex",
    arguments:
      '--no-alt-screen -c model_reasoning_effort="medium" -c approvals_reviewer="user"',
  });
  const browserPath = join(demo.home, "bin", "chromium");
  await symlink(chromium.executablePath(), browserPath);
  const installed = await app.request("browserPreview.install", {
    source: "system",
    browserPath,
  });
  if (installed.diagnostics?.canAllowNoSandbox)
    await app.request("browserPreview.setAllowNoSandbox", { allow: true });
  await registerWebHost(page, app);
  await openFolder(page, { ...app, folder: demo.folder });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator('[data-iori-action="settings-display"]').click();
  await page.locator('[data-iori-action="display-theme"]').click();
  await page.locator('[data-iori-option="theme-dark"]').click();
  await page.locator('[data-iori-action="terminal-text-size"]').click();
  await page.locator('[data-iori-option="terminal-size-16"]').click();
  await page.locator('[data-iori-action="settings-close"]').click();
  const resize = page.getByRole("separator", {
    name: "Resize sidebar",
    exact: true,
  });
  const handle = (await resize.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 50);
  await page.mouse.down();
  await page.mouse.move(240, handle.y + 50, { steps: 16 });
  await page.mouse.up();
  await launch(page, "Web development");
  await expect(visibleTerminal(page)).toHaveAttribute(
    "data-iori-stream-state",
    "ready",
  );
  await expect
    .poll(async () => (await clientTerminal(page)).text)
    .toMatch(/Opus 5.5|claude-opus-5-5/);
  const parent = await terminalId(visibleTerminal(page));
  const orchestrator = page.locator(`[data-iori-terminal-row="${parent}"]`);
  await splitBoard(page);
  await openRightView(page, "preview");
  const address = page.getByRole("textbox", { name: "URL or port number" });
  await address.fill(demo.url);
  await address.press("Enter");
  const canvas = page.locator('canvas[aria-label="Web Preview"]');
  await expect(canvas).toBeVisible();
  await expect.poll(() => previewBrightness(canvas)).toBeGreaterThan(128);
  await page.locator('[data-iori-tab-kind="board"]').click();
  // Open subsequent sidebar selections in the left pane.
  await orchestrator.click();
  const board = page.locator('[data-iori-view="board"]');
  await expect(board).toBeVisible();
  const grid = board.locator(".board-grid");
  await expect(grid).toBeVisible();
  expect((await board.boundingBox())!.width).toBeGreaterThanOrEqual(776);
  const expectTwoColumns = () =>
    playwrightExpect(grid).toHaveCSS("grid-template-columns", /^\S+px \S+px$/);
  await expectTwoColumns();
  await page.screenshot({
    path: join(output, "parent-ready.png"),
    scale: "device",
  });
  if (process.env.IORI_DEMO_PAUSE === "1") {
    // The operator checks the full window at README width before any recording.
    // Optional slash commands are ordinary CLI operations, never model responses.
    await writeFile(join(output, "preview-ready"), "ready\n");
    let previewNumber = 0;
    let previousText: string | undefined;
    await mkdir(join(output, "preview"), { recursive: true });
    await expect
      .poll(async () => {
        const commandFile = join(output, "preview-command.json");
        const command = await readFile(commandFile, "utf8").catch((error) => {
          if (error.code !== "ENOENT") throw error;
          return undefined;
        });
        if (command) {
          await rm(commandFile);
          const { text, key } = JSON.parse(command);
          if (text) await page.keyboard.type(text, { delay: 80 });
          if (key) await page.keyboard.press(key);
        }
        const screen = await clientTerminal(page);
        if (screen.text !== previousText) {
          previousText = screen.text;
          const name = String(previewNumber++).padStart(3, "0");
          await page.screenshot({
            path: join(output, "preview", `${name}.png`),
            scale: "device",
          });
          await writeFile(
            join(output, "preview", `${name}.json`),
            JSON.stringify(screen, null, 2),
          );
          await writeFile(
            join(output, "preview-screen.json"),
            JSON.stringify(
              { ...screen, image: `preview/${name}.png` },
              null,
              2,
            ),
          );
        }
        return access(join(output, "continue-recording")).then(
          () => true,
          () => false,
        );
      })
      .toBe(true);
    await page.screenshot({
      path: join(output, "readability.png"),
      scale: "device",
    });
  }
  const source = (path: string) => readFile(join(demo.folder, path), "utf8");
  const initialApp = await source("src/App.jsx");
  const initialStyle = await source("src/style.css");
  // The parent is already running. Expand tool output only for the next
  // Claude Code launch (Reviewer), so its initial delivery scrolls away.
  await app.request("cli.arguments.set", {
    cliId: "claude",
    arguments: "--verbose",
  });
  await visibleTerminal(page).click();
  if (
    /esc to decline|Make auto mode your default/i.test(
      (await clientTerminal(page)).text,
    )
  ) {
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await clientTerminal(page)).text)
      .not.toMatch(/esc to decline|Make auto mode your default/i);
  }
  await visibleTerminal(page).getByRole("textbox").pressSequentially(prompt);
  await expect
    .poll(async () => (await clientTerminal(page)).text.replace(/\s+/gu, " "))
    .toContain(prompt);
  const camera = await captureScenes(page, output);
  const finish = registerCleanup(() => camera.finish());
  const children = async () =>
    (await app.request("teams.children", { cwd: demo.folder })).children;
  async function waitForChild(role: string) {
    const child = async () =>
      (await children()).find((item) => item.role === role && item.terminalId);
    await expect.poll(child).toBeTruthy();
    const agent = (await child())!;
    await expect(
      board.locator(`[data-iori-board-agent="${agent.id}"]`),
    ).toBeVisible();
    return agent;
  }
  async function recordChild(role: string) {
    const child = await waitForChild(role);
    const name = role.toLowerCase();
    const row = page
      .locator(`[data-iori-child-id="${child.id}"]`)
      .getByRole("button")
      .first();
    await camera.click(name, row);
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      child.terminalId!,
    );
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-stream-state",
      "ready",
    );
    await camera.checkpoint(name + "-active");
    await expect
      .poll(
        async () =>
          (await children()).find((item) => item.id === child.id)?.state,
      )
      .toMatch(/^(reported|finished)$/u);
    await camera.checkpoint(name + "-reported");
    await camera.hold(1000);
  }
  try {
    await camera.scene("01-request", async () => {
      await camera.checkpoint("typed");
      await camera.hold(1200);
      await page.keyboard.press("Enter");
      await camera.checkpoint("sent");
      console.log("Request sent to real Claude Code");
      await waitForChild("Worker");
      await camera.checkpoint("delegated");
      await camera.hold(1000);
      assert.equal(
        (await children()).some((child) => child.role === "Reviewer"),
        false,
      );
    });
    await camera.scene("02-worker", async () => {
      await recordChild("Worker");
    });
    await camera.scene("03-reviewer", async () => {
      await recordChild("Reviewer");
    });
    await camera.scene("04-accept", async () => {
      await camera.click("orchestrator", orchestrator);
      await expect(visibleTerminal(page)).toHaveAttribute(
        "data-iori-terminal-id",
        parent,
      );
      await camera.checkpoint("parent-active");
      await expect
        .poll(async () => {
          const agents = await children();
          return (
            agents.length === 2 &&
            agents.every(
              (child) =>
                child.state === "finished" && child.decision === "accept",
            )
          );
        })
        .toBe(true);
      await camera.checkpoint("accepted");
      await camera.hold(1000);
      await expect
        .poll(async () => {
          const result = await app.request("teams.board", { cwd: demo.folder });
          const plan = result.conversations.find(
            (c) => c.terminalId === parent,
          )?.plan;
          return Boolean(
            plan?.tasks.length &&
            plan.tasks.every((task) => task.state === "done"),
          );
        })
        .toBe(true);
      assert.notEqual(await source("src/App.jsx"), initialApp);
      assert.notEqual(await source("src/style.css"), initialStyle);
      await access(join(demo.folder, "dist/index.html"));
      // The visible Board refreshes independently of the Host API.
      const finished = board.locator('[data-iori-action="board-finished"]');
      await expect(finished).toHaveText("2 Finished");
      await expect(board.getByText(/^(\d+) of \1 done$/)).toBeVisible();
      await camera.click("finished", finished);
      await expectTwoColumns();
      const viewport = page.viewportSize()!;
      for (const child of await children()) {
        const card = board.locator(`[data-iori-board-agent="${child.id}"]`);
        await expect(card).toContainText("Accepted");
        await playwrightExpect(card).toBeInViewport({ ratio: 1 });
        const box = await card.boundingBox();
        assert.ok(box);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      }
      await camera.checkpoint("board-done");
      await camera.hold(2000);
      await writeFile(
        join(output, "board.json"),
        JSON.stringify(
          await app.request("teams.board", { cwd: demo.folder }),
          null,
          2,
        ),
      );
    });
    await camera.scene("05-preview", async () => {
      await camera.click(
        "preview",
        page.locator('[data-iori-tab-kind="preview"]'),
      );
      await expect(canvas).toBeVisible();
      const position = await togglePosition(browser, demo.url, canvas);
      await expect.poll(() => previewBrightness(canvas)).toBeGreaterThan(128);
      await camera.checkpoint("preview-before");
      await camera.hold(1600);
      await camera.click("toggle", canvas, position);
      await expect.poll(() => previewBrightness(canvas)).toBeLessThan(128);
      await camera.checkpoint("preview-dark");
      await camera.hold(2000);
    });
    await mkdir(join(output, "sample"), { recursive: true });
    for (const file of [
      "src/App.jsx",
      "src/style.css",
      "package.json",
      "AGENTS.md",
    ]) {
      await mkdir(dirname(join(output, "sample", file)), { recursive: true });
      await writeFile(
        join(output, "sample", file),
        await readFile(join(demo.folder, file)),
      );
    }
    await writeFile(
      join(output, "children.json"),
      JSON.stringify({ children: await children() }, null, 2),
    );
    console.log(
      "Worker and Reviewer accepted; plan complete; dark mode enabled in Web Preview",
    );
  } finally {
    await finish();
  }
});

// The unshared preview is a canvas. Measure the same Vite page in a fresh
// browser context at its actual viewport, then click only the product canvas.
async function togglePosition(browser: Browser, url: string, canvas: Locator) {
  const box = (await canvas.boundingBox())!;
  const viewport = {
    width: Math.round(box.width),
    height: Math.round(box.height),
  };
  const sample = await browser.newPage({
    viewport,
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  try {
    await sample.goto(url);
    const control = sample
      .getByRole("switch", { includeHidden: true })
      .or(sample.getByRole("checkbox", { includeHidden: true }))
      .or(sample.getByRole("button"));
    const target = await control.evaluate((element) => {
      // A custom switch may hide its native checkbox inside a visible label.
      const box = element.getBoundingClientRect();
      const label = element instanceof HTMLInputElement && element.labels?.[0];
      return label && (box.width <= 1 || box.height <= 1)
        ? label.getBoundingClientRect().toJSON()
        : box.toJSON();
    });
    return {
      x: ((target.x + target.width / 2) * box.width) / viewport.width,
      y: ((target.y + target.height / 2) * box.height) / viewport.height,
    };
  } finally {
    await sample.close();
  }
}

function previewBrightness(canvas: Locator) {
  return canvas.evaluate((element: HTMLCanvasElement) => {
    const sample = document.createElement("canvas");
    sample.width = sample.height = 32;
    const context = sample.getContext("2d")!;
    context.drawImage(element, 0, 0, 32, 32);
    const { data } = context.getImageData(0, 0, 32, 32);
    let total = 0;
    for (let p = 0; p < data.length; p += 4)
      total += data[p] + data[p + 1] + data[p + 2];
    return total / (32 * 32 * 3);
  });
}
