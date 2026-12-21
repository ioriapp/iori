import { chromium, type Locator, type Page } from "@playwright/test";
import { once } from "node:events";
import { symlink } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { observeWebTerminal } from "./fixtures/browser.ts";
import { launch } from "./fixtures/journeys.ts";
import {
  type App,
  expect,
  openFolder,
  registerWebHost,
  sendLine,
  terminalId,
  test,
  visibleTerminal,
} from "./fixtures/test.ts";

async function exposeBrowser(app: App) {
  if (process.platform !== "linux") return;
  const path = join(app.folder, "..", "bin", "chromium");
  await symlink(chromium.executablePath(), path);
  return path;
}

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  return address.port;
}

const position = { x: 1, y: 1 };
async function printLink(
  page: Page,
  app: App,
  link: string,
  displayed?: (text: string) => Promise<void>,
) {
  const terminal = visibleTerminal(page);
  await sendLine(terminal, `printf '\\033[2J\\033[H%s\\n' '${link}'`);
  const output = "\x1b[H" + link;
  if (displayed) await displayed(output);
  else await app.terminalText(await terminalId(terminal), output);
  return terminal.locator(".xterm-screen");
}

async function expectSetup(page: Page) {
  await expect(
    page.getByRole("heading", { name: "Web Preview" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^(Enable|Install) and open$/ }),
  ).toBeVisible();
}

async function enableFromSettings(settings: Locator, app: App, path?: string) {
  const page = settings.page();
  if (path) {
    await settings
      .getByRole("combobox", { name: "Browser", exact: true })
      .click();
    await page
      .getByRole("option", { name: /^Chromium(?: |$)/ })
      .last()
      .click();
  }
  await settings.getByRole("button", { name: "Enable", exact: true }).click();
  const sandbox = settings.getByRole("switch", {
    name: /Allow running without a sandbox/,
  });
  const ready = settings.getByText("Ready", { exact: true });
  await expect(ready.or(sandbox)).toBeVisible();
  if (
    (await app.request("browserPreview.status", {})).diagnostics
      ?.canAllowNoSandbox
  )
    await sandbox.click();
}

async function enablePreview(app: App) {
  const browserPath = await exposeBrowser(app);
  const installed = await app.request("browserPreview.install", {
    source: "system",
    browserPath,
  });
  if (installed.diagnostics?.canAllowNoSandbox)
    await app.request("browserPreview.setAllowNoSandbox", { allow: true });
  return browserPath;
}

async function openLink(screen: Locator, isMobile: boolean) {
  if (isMobile) {
    await screen.page().setViewportSize({ width: 390, height: 844 });
    await screen.tap({ position });
  } else {
    await screen.hover({ position });
    await expect(screen).toHaveClass(/xterm-cursor-pointer/);
    await screen.click({ position });
  }
}

async function sessionStorageContents(page: Page, app: App, isMobile: boolean) {
  const cdp = await page.context().newCDPSession(page);
  const { entries } = await cdp.send("DOMStorage.getDOMStorageItems", {
    storageId: {
      securityOrigin: new URL(page.url()).origin,
      isLocalStorage: false,
    },
  });
  await cdp.detach();
  if (isMobile) expect(JSON.stringify(entries)).toContain(app.folder);
  return JSON.stringify(entries);
}

test(
  "Hostの設定でWebプレビューを有効にし、閲覧データを消去して使用を解除する",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const path = await exposeBrowser(app);
    await app.open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings
      .getByRole("button", { name: "Web Preview", exact: true })
      .click();
    const absent = settings.getByText("Not installed", { exact: true });
    await expect(absent).toBeVisible();
    await expect(
      settings.getByRole("heading", { name: "Web Preview", exact: true }),
    ).toHaveCount(1);
    await enableFromSettings(settings, app, path);
    const ready = settings.getByText("Ready", { exact: true });
    await expect(ready).toBeVisible();
    await settings.getByRole("button", { name: "Clear browsing data" }).click();
    await expect(
      settings.getByRole("button", { name: "Cleared" }),
    ).toBeDisabled();
    await settings
      .getByRole("button", { name: "Stop using", exact: true })
      .click();
    await expect(absent).toBeVisible();
  },
);

test(
  "PCのTerminalで左クリックはポート転送、右クリックと新しいタブはWebプレビューを開く",
  { tag: ["@desktop", "@web-only"] },
  async ({ page, context, registeredApp: app }) => {
    await using server = createServer((req, res) =>
      res.end("Forwarded " + req.url),
    );
    const link = `http://localhost:${await listen(server)}/preview`;
    await app.open(page);
    await openFolder(page, app);
    await launch(page, "Bash");
    const screen = await printLink(page, app, link);
    await screen.hover({ position });
    await expect(screen).toHaveClass(/xterm-cursor-pointer/);
    const opened = context.waitForEvent("page");
    await screen.click({ position });
    const browser = await opened;
    await expect(browser).toHaveURL(/^http:\/\/127\.0\.0\.1:\d+\/preview$/);
    await expect(browser.locator("body")).toHaveText("Forwarded /preview");
    await browser.close();
    await screen.click({ position, button: "right" });
    await page.getByRole("menuitem", { name: "Open in Web Preview" }).click();
    await expectSetup(page);
    await expect(page.getByText(link, { exact: true })).toBeVisible();
    await launch(page, "Web Preview");
    await expectSetup(page);
    await expect(page.getByText(link, { exact: true })).toBeHidden();
  },
);

test.describe("セルフホストWebUIのWebプレビュー", { tag: "@web-only" }, () => {
  test.use({ selfHostedWeb: true });

  test(
    "スマホでピンチ拡大した位置をタップし、倍率をリセットする",
    { tag: "@phone" },
    async ({ page, app }) => {
      await enablePreview(app);
      await using server = createServer((_, res) => {
        res.setHeader("Content-Type", "text/html");
        res.end(`<meta name="viewport" content="width=device-width,initial-scale=1">
          <button style="position:fixed;left:57%;top:45%;width:6%;height:10%"
            onclick="history.pushState(null,'','/detail')">Go</button>
          <script>history.replaceState(null,'','/ready')</script>`);
      });
      const url = "http://localhost:" + (await listen(server)) + "/";
      await registerWebHost(page, app);
      await openFolder(page, app, true);
      await launch(page, "Web Preview");
      const address = page.getByRole("textbox", { name: "URL or port number" });
      await address.fill(url);
      await address.press("Enter");
      const bar = page.getByRole("textbox", { name: "URL", exact: true });
      await expect(bar).toHaveValue(url + "ready");
      const canvas = page.locator('canvas[aria-label="Web Preview"]');
      await expect(canvas).toBeVisible();
      const box = (await canvas.boundingBox())!;
      const y = box.y + box.height / 2;
      const x = (fraction: number) => box.x + box.width * fraction;
      const cdp = await page.context().newCDPSession(page);
      try {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [
            { x: x(0.4), y },
            { x: x(0.6), y },
          ],
        });
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [
            { x: x(0.3), y },
            { x: x(0.7), y },
          ],
        });
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
      } finally {
        await cdp.detach();
      }
      await page.touchscreen.tap(x(0.7), y);
      await expect(bar).toHaveValue(url + "detail");
      await page.getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("menuitem", { name: "Reset zoom · 200%" }).click();
      await expect(canvas).toBeInViewport({ ratio: 1 });
    },
  );

  test(
    "使用中の閲覧データの消去は確認し、使用解除後に再び有効にすると最後のページを開く",
    { tag: "@desktop" },
    async ({ page, app }) => {
      const browserPath = await enablePreview(app);
      await using server = createServer((req, res) => {
        res.setHeader("Content-Type", "text/html");
        res.end(
          req.url === "/detail"
            ? "<title>Detail</title>"
            : `<select style="position:absolute;inset:0;width:100%;height:100%" onchange="location.href='/detail'"><option>Home</option><option disabled>Unavailable</option><option>Detail</option></select>`,
        );
      });
      const url = "http://localhost:" + (await listen(server)) + "/";
      await registerWebHost(page, app);
      await openFolder(page, app);
      await launch(page, "Web Preview");
      const address = page.getByRole("textbox", { name: "URL or port number" });
      await address.fill(url);
      await address.press("Enter");
      const canvas = page.locator('canvas[aria-label="Web Preview"]');
      await expect(canvas).toBeVisible();
      const settings = page.getByRole("dialog", { name: "Settings" });
      async function openSettings() {
        await page
          .getByRole("button", { name: "Settings", exact: true })
          .click();
        await settings
          .getByRole("button", { name: "Web Preview", exact: true })
          .click();
      }
      await openSettings();
      const clear = settings.getByRole("button", {
        name: "Clear browsing data",
      });
      await clear.click();
      const confirm = page.getByRole("dialog", {
        name: "Clear browsing data?",
      });
      await expect(confirm).toContainText(url);
      await expect(
        confirm.getByRole("button", { name: "Cancel" }),
      ).toBeFocused();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      const viewport = (await canvas.boundingBox())!;
      await page.getByRole("button", { name: "Zoom in" }).click();
      await page.mouse.move(
        viewport.x + viewport.width / 2,
        viewport.y + viewport.height / 2,
      );
      await page.mouse.wheel(viewport.width, 0);
      await expect(canvas.locator("..")).not.toHaveJSProperty("scrollLeft", 0);
      const image = (await canvas.boundingBox())!;
      expect(Math.round(image.x + image.width)).toBeLessThanOrEqual(
        Math.round(viewport.x + viewport.width),
      );
      await canvas.click();
      const popup = page.getByRole("dialog", { name: "Web Preview" });
      await expect(popup.getByRole("button", { name: "Home" })).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(popup.getByRole("button", { name: "Detail" })).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(popup.getByRole("button", { name: "Home" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(popup).toBeHidden();
      await canvas.click();
      await expect(popup.getByRole("button", { name: "Home" })).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      const bar = page.getByRole("textbox", { name: "URL", exact: true });
      await expect(bar).toHaveValue(url + "detail");
      await openSettings();
      await settings
        .getByRole("button", { name: "Stop using", exact: true })
        .click();
      await page.getByRole("button", { name: "Close and stop using" }).click();
      await expect(
        settings.getByText("Not installed", { exact: true }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(
        page.getByText(url + "detail", { exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Open settings" }).click();
      await enableFromSettings(settings, app, browserPath);
      await expect(settings.getByText("Ready", { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(canvas).toBeVisible();
      await expect(bar).toHaveValue(url + "detail");
      await openSettings();
      await clear.click();
      await expect(confirm).toContainText(url + "detail");
      await confirm.getByRole("button", { name: "Close and clear" }).click();
      await expect(
        settings.getByRole("button", { name: "Cleared" }),
      ).toBeDisabled();
    },
  );

  test(
    "スマホでTerminalのlocalhostリンクをタップすると未導入のWebプレビューを開く",
    { tag: "@phone" },
    async ({ page, app }) => {
      const displayed = observeWebTerminal(page);
      await registerWebHost(page, app);
      await openFolder(page, app, true);
      await launch(page, "Bash");
      const link = "http://localhost:3000";
      const screen = await printLink(page, app, link, displayed);
      await screen.tap({ position });
      await expectSetup(page);
      await expect(page.getByText(link + "/", { exact: true })).toBeVisible();
    },
  );

  test(
    "Terminalからライブ表示を開き別ポートを許可して再読み込みし、URLとセッションを保存しない",
    { tag: ["@desktop", "@phone"] },
    async ({ page, app, isMobile }) => {
      await enablePreview(app);
      let hits = 0;
      await using other = createServer((_, res) => {
        hits++;
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.end("allowed");
      });
      const origin = "http://127.0.0.1:" + (await listen(other));
      await using server = createServer((_, res) => {
        res.setHeader("Content-Type", "text/html");
        res.end(
          `<body>Web Preview<script>
              fetch('${origin}').then(r => r.text())
                .then(path => history.replaceState(null, "", path)).catch(() => {});
            </script>`,
        );
      });
      const address = "localhost:" + (await listen(server));
      const url = "http://" + address + "/";
      const layouts: string[] = [];
      page.on("websocket", (socket) =>
        socket.on("framesent", ({ payload }) => {
          if (
            typeof payload !== "string" ||
            !payload.includes("native_save_workspace_layout")
          )
            return;
          const { command, args } = JSON.parse(payload);
          if (command === "native_save_workspace_layout")
            layouts.push(JSON.stringify(args.layout));
        }),
      );
      const displayed = observeWebTerminal(page);
      await registerWebHost(page, app);
      await openFolder(page, app, isMobile);
      await launch(page, "Bash");
      const screen = await printLink(
        page,
        app,
        isMobile ? address : url,
        displayed,
      );
      layouts.length = 0;
      await openLink(screen, isMobile);
      const bar = page.getByRole("textbox", { name: "URL", exact: true });
      await expect(bar).toHaveValue(url);
      await expect(
        page.locator('canvas[aria-label="Web Preview"]'),
      ).toBeVisible();
      const blocked = page.getByRole("status").filter({ hasText: origin });
      await expect(blocked).toBeVisible();
      expect(hits).toBe(0);
      for (const name of [
        "Allow in this tab",
        "Allow in this worktree",
        "Close",
      ])
        await expect(
          blocked.getByRole("button", { name, exact: true }),
        ).toBeInViewport({ ratio: 1 });
      await blocked.getByRole("button", { name: "Allow in this tab" }).click();
      await expect(blocked).toBeHidden();
      await page.getByRole("button", { name: "Reload", exact: true }).click();
      await expect(bar).toHaveValue(url + "allowed");
      expect(hits).toBe(1);
      const { activeSessions } = await app.request("browserPreview.status", {});
      const session = activeSessions.find(
        (item) => item.url === url + "allowed",
      );
      expect(session).toBeDefined();
      const storage = await sessionStorageContents(page, app, isMobile);
      expect(layouts.length).toBeGreaterThan(0);
      for (const saved of [layouts.join("\n"), storage]) {
        expect(saved).not.toContain(address);
        expect(saved).not.toContain(session!.sessionId);
      }
    },
  );
});
