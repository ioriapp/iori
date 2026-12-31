import type { Page } from "@playwright/test";
import { once } from "node:events";
import { watch } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { inviteToText } from "../../packages/protocol/src/index.ts";
import { observeWebTerminal } from "./fixtures/browser.ts";
import { hostSettings, launch, openPath } from "./fixtures/journeys.ts";
import { png, repository } from "./support/reading.ts";
import {
  test,
  expect,
  visibleTerminal,
  terminalId,
  sendLine,
  browserRegistration as registration,
  registerWebBrowser as register,
  registerWebHost as registerHost,
} from "./fixtures/test.ts";

test.use({ selfHostedWeb: true });

test.describe("iPhone のブラウザ登録", () => {
  test.use({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
  });

  test(
    "QRコードの読み取りから戻っても入力を保ち、許可後に招待だけを置き換える",
    { tag: ["@phone", "@web-only"] },
    async ({ page, app }) => {
      const url = new URL(app.url);
      const code = new URLSearchParams(url.hash.slice(1)).get("invite")!;
      await page.addInitScript((invitation) => {
        let allowed = false;
        navigator.mediaDevices.getUserMedia = async () => {
          if (!allowed) throw new DOMException("", "NotAllowedError");
          const canvas = document.createElement("canvas");
          const stream = canvas.captureStream();
          canvas.getContext("2d")!.fillRect(0, 0, 1, 1);
          return stream;
        };
        document.addEventListener("test-allow-camera", () => {
          allowed = true;
        });
        Object.assign(window, {
          BarcodeDetector: class {
            static async getSupportedFormats() {
              return ["qr_code"];
            }
            async detect() {
              return [{ rawValue: invitation }];
            }
          },
        });
      }, app.url);
      await page.goto(url.origin);
      await page.addStyleTag({ content: "html { font-size: 12px; }" });
      const invitation = page.getByLabel("Invitation", { exact: true });
      const device = page.getByLabel("Device name");
      await expect(invitation).toHaveCSS("font-size", "16px");
      await invitation.fill("previous");
      await device.fill("Phone");
      const scan = page.getByRole("button", { name: "Scan QR code" });
      await scan.tap();
      const dialog = page.getByRole("dialog", { name: "Scan QR code" });
      await expect(dialog).toContainText("Allow camera access");
      await page.goBack();
      await expect(dialog).toBeHidden();
      await expect(invitation).toHaveValue("previous");
      await scan.tap();
      const retry = dialog.getByRole("button", { name: "Retry" });
      await retry.dispatchEvent("test-allow-camera");
      await retry.tap();
      await expect(dialog).toBeHidden();
      await expect(invitation).toHaveValue(code);
      await expect(device).toHaveValue("Phone");
      await expect(device).toBeFocused();
      await expect(device).toBeInViewport({ ratio: 1 });
      await expect(page).toHaveURL(url.origin + "/");
      await page.getByRole("button", { name: "Register", exact: true }).tap();
      await expect(registration(page)).toBeHidden();
      const banner = page
        .getByRole("status")
        .filter({ hasText: "Add to Home Screen in Safari" });
      await expect(banner).toBeVisible();
      await expect(page.getByLabel("Host invitation code")).toBeVisible();
      await expect(page.getByText(/Browser registered/)).toHaveCount(0);
      await banner.getByRole("button", { name: "Close" }).tap();
      await expect(banner).toBeHidden();
    },
  );
});

test(
  "Androidのブラウザでは登録直後だけChromeの案内を表示し、閉じられる",
  { tag: ["@phone", "@web-only"] },
  async ({ page, app }) => {
    await register(page, app.url, "Android");
    const banner = page
      .getByRole("status")
      .filter({ hasText: "install iori from the Chrome menu" });
    await expect(banner).toBeVisible();
    await banner.getByRole("button", { name: "Close" }).tap();
    await expect(banner).toBeHidden();
    await page.reload();
    await expect(page.getByLabel("Host invitation code")).toBeVisible();
    await expect(banner).toHaveCount(0);
    await expect(page.getByText(/Browser registered/)).toHaveCount(0);
  },
);

test(
  "ホーム画面から起動したアプリでは登録後にインストールを案内しない",
  { tag: ["@phone", "@web-only"] },
  async ({ page, app }) => {
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "standalone", { value: true }),
    );
    await register(page, app.url, "Home Screen");
    await expect(page.getByLabel("Host invitation code")).toBeVisible();
    await expect(page.getByText(/This browser is registered/)).toHaveCount(0);
  },
);

async function upload(page: Page, body: string) {
  const uploads = page.getByRole("treeitem", { name: "uploads", exact: true });
  await uploads.click({ button: "right" });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Upload files…" }).click();
  await (
    await chooser
  ).setFiles({
    name: "test.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(body),
  });
  return uploads;
}

async function download(page: Page, name: string, action: string) {
  await page
    .getByRole("treeitem", { name, exact: true })
    .click({ button: "right" });
  const saved = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: action, exact: true }).click();
  const file = await saved;
  expect(file.url()).toContain("/api/downloads/");
  expect(file.suggestedFilename()).toBe(
    action === "Download…" ? name : name + ".zip",
  );
  return readFile(await file.path());
}

const settings = (page: Page) =>
  page.getByRole("button", { name: "Settings", exact: true }).click();
const theme = (page: Page) => page.getByRole("combobox", { name: "Theme" });
const draft = (page: Page) =>
  page.getByRole("textbox", { name: "Type a command…" });

async function revokeCurrentBrowser(page: Page, guidance = "iori-web invite") {
  await settings(page);
  await page.getByRole("tab", { name: "Browsers", exact: true }).click();
  const revoke = { name: "Revoke registration" };
  const current = page
    .getByRole("listitem")
    .filter({ hasText: "This browser" })
    .getByRole("button", revoke);
  await expect(current).toBeVisible();
  await current.click();
  const dialog = page.getByRole("dialog", {
    name: "Revoke this browser’s registration?",
  });
  await expect(dialog).toContainText("Desk");
  await expect(dialog).toContainText(guidance);
  await expect(dialog).toContainText(
    "All browsers and Home Screen apps using this registration will disconnect.",
  );
  await dialog.getByRole("button", revoke).click();
  await expect(registration(page)).toBeVisible();
}

test(
  "招待リンクをコピーして別のブラウザで登録できる",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ app, page, context, browser }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(app.url);
    await expect(
      page.getByText(/This will register this browser/),
    ).toBeVisible();
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    const pasted = page.getByLabel("Device name");
    await pasted.press("Control+v");
    await expect(pasted).toHaveValue(app.url);
    const other = await browser.newContext({ locale: "en-US" });
    try {
      const second = await other.newPage();
      await register(second, await pasted.inputValue(), "Tablet");
      await expect(second.getByLabel("Host invitation code")).toBeVisible();
    } finally {
      await other.close();
    }
  },
);

test(
  "クリップボードが使えない場合はアドレス欄から招待リンクをコピーする方法を案内する",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ app, page }) => {
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", { value: undefined }),
    );
    await page.goto(app.url);
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByRole("alert")).toHaveText(
      "Could not copy. Copy the full URL from the address bar and open it in the browser you want to use.",
    );
    await expect(page).toHaveURL(app.url);
  },
);

test(
  "登録済みのモバイルで招待リンクを開くとワークスペースの復元後も履歴に招待を残さない",
  { tag: ["@phone", "@web-only"] },
  async ({ app, page, context }) => {
    await registerHost(page, app);
    await openPath(page, app.folder, app.hostKey, true);
    // Change the query so the browser loads a new document in the same tab.
    const link = new URL(app.url);
    link.search = "?view=main";
    await page.goto(link.href);
    await expect(
      page.getByText(/This browser is already registered/),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Back to list" }),
    ).toBeVisible();
    // Back would trigger hashchange and remove the invitation a second time.
    const session = await context.newCDPSession(page);
    const { entries } = await session.send("Page.getNavigationHistory");
    expect(entries.some(({ url }) => url.includes("#invite="))).toBe(false);
  },
);

test(
  "登録応答のCookieが届かなければ設定の確認と再招待を案内する",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ app, page, request }) => {
    await page.route("**/api/invites/accept", async (route) => {
      // Keep the server's Set-Cookie in a separate request context.
      const response = await request.fetch(route.request());
      await route.fulfill({
        status: response.status(),
        json: await response.json(),
      });
    });
    await page.goto(app.url);
    await page.getByLabel("Device name").fill("Laptop");
    await page.getByRole("button", { name: "Register", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText(
      "This browser could not stay signed in. Check your cookie and reverse proxy settings, then try again with a new invitation.",
    );
    await expect(page).toHaveURL(new URL("/", app.url).href);
    await expect(page.getByLabel("Invitation", { exact: true })).toBeEditable();
    await expect(page.getByLabel("Device name")).toHaveValue("Laptop");
  },
);

test(
  "招待リンクから登録中に通信が切れても、コードを再入力せずに登録し直せる",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page }) => {
    await page.route("**/api/invites/accept", (route) => route.abort(), {
      times: 1,
    });
    await page.goto(app.url);
    const device = page.getByLabel("Device name");
    await device.fill("Laptop");
    const submit = page.getByRole("button", { name: "Register", exact: true });
    await submit.click();
    await expect(page.getByText(/Could not connect to iori-web/)).toBeVisible();
    await expect(page).toHaveURL(app.url);
    await expect(
      page.getByText(new URL(app.url).origin, { exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Invitation", { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Scan QR code" }),
    ).toHaveCount(0);
    await expect(device).toHaveValue("Laptop");
    await page.route("**/api/session", (route) => route.abort(), { times: 1 });
    await submit.click();
    await expect(page.getByText(/Could not connect to iori-web/)).toBeVisible();
    await expect(page).toHaveURL(new URL("/", app.url).href);
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByLabel("Host invitation code")).toBeVisible();
  },
);

test(
  "ブラウザ登録中に配色と招待リンクの変更を反映し、リンクの貼り付けでも登録できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page }) => {
    const url = new URL(app.url);
    const code = new URLSearchParams(url.hash.slice(1)).get("invite")!;
    const field = page.getByLabel("Invitation", { exact: true });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(url.origin);
    await expect(registration(page)).toBeVisible();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
    await expect(
      page.getByText("This connection is not encrypted.", { exact: false }),
    ).toHaveCount(0);
    await expect(page.getByText(/clipboard access/i)).toHaveCount(0);
    const issue = page.getByText(
      "In the PC app, open Mobile and WebUI and choose Invite a new browser.",
    );
    await expect(issue).toBeVisible();
    const cli = page.getByText(/run iori-web invite/);
    await expect(cli).toBeHidden();
    await page.getByText("Other ways to get an invitation").click();
    await expect(cli).toBeVisible();
    await expect(
      page.getByText(/In a registered browser, choose Settings/),
    ).toBeVisible();
    const expired = url.origin + "/#invite=expired";
    await page.goto(expired);
    await expect(page.getByText(url.origin, { exact: true })).toBeVisible();
    await expect(page).toHaveURL(expired);
    await page.reload();
    await expect(page.getByText(url.origin, { exact: true })).toBeVisible();
    await expect(page).toHaveURL(expired);
    await expect(field).toHaveCount(0);
    const scan = page.getByRole("button", { name: "Scan QR code" });
    await expect(scan).toHaveCount(0);
    await expect(issue).toHaveCount(0);
    await expect(cli).toHaveCount(0);
    const name = page.getByLabel("Device name");
    await name.fill("Laptop");
    const submit = page.getByRole("button", { name: "Register", exact: true });
    await submit.click();
    await expect(
      page.getByText(/This invitation cannot be used/),
    ).toBeVisible();
    await expect(page).toHaveURL(url.origin + "/");
    await expect(name).toHaveValue("Laptop");
    await expect(scan).toBeVisible();
    const other = "https://other.example/#invite=" + code;
    await field.fill(other);
    await expect(field).toHaveValue(other);
    const destinationError = page.getByText(
      /This invitation link is for another WebUI/,
    );
    await expect(destinationError).toBeVisible();
    await name.fill("Desk");
    await expect(destinationError).toBeVisible();
    await expect(submit).toBeDisabled();
    await field.fill("https://");
    await expect(field).toHaveValue("https://");
    await field.fill("iori://pair/" + code);
    await expect(destinationError).toHaveCount(0);
    await expect(
      page.getByText("Check the invitation and paste it again."),
    ).toBeVisible();
    await expect(submit).toBeDisabled();
    await field.fill(app.url);
    await expect(field).toHaveValue(code);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await submit.click();
    await expect(page.getByLabel("Host invitation code")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Connect to a Host" }),
    ).toBeVisible();
    await expect(page.getByText(/This browser is registered/)).toHaveCount(0);
  },
);

test(
  "別のブラウザで追加したHostは共有の案内から開け、更新するまで招待とサーバー名を保つ",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page, browser }) => {
    await registerHost(page, app);
    await expect(
      page.getByRole("button", { name: / Connected$/ }),
    ).toBeVisible();
    await settings(page);
    await page.getByRole("tab", { name: "Browsers", exact: true }).click();
    await page.getByRole("button", { name: "Invite a new browser" }).click();
    const link = await page
      .getByLabel("Invitation link", { exact: true })
      .inputValue();
    await page.locator('[data-iori-action="settings-close"]').click();
    const alreadyRegistered = await page.context().newPage();
    await alreadyRegistered.goto(link);
    await expect(alreadyRegistered).toHaveURL(new URL("/", link).href);
    const notice = alreadyRegistered
      .getByRole("status")
      .filter({ hasText: "This browser is already registered." });
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "Close" }).click();
    await expect(notice).toBeHidden();
    await alreadyRegistered.close();
    const other = await app.addHost();
    const context = await browser.newContext({ locale: "en-US" });
    try {
      const second = await context.newPage();
      await register(second, link, "Tablet");
      const add = async (target: Page) => {
        await settings(target);
        await target.getByRole("tab", { name: "Host", exact: true }).click();
        await target
          .getByRole("dialog", { name: "Settings" })
          .getByRole("button", { name: "Add Host", exact: true })
          .click();
      };
      const enter = async (target: Page, code: string) => {
        await target
          .getByRole("textbox", { name: "Host invitation code", exact: true })
          .fill(code);
        await target
          .getByRole("button", { name: "Continue", exact: true })
          .click();
      };
      // The second browser already has the list that predates the new Host.
      await add(second);
      await expect(
        second.getByRole("dialog", { name: "Connect to a Host" }),
      ).toBeVisible();
      await add(page);
      await enter(page, other.inviteText);
      const server = "Shared iori-web";
      await page.getByLabel("iori-web device name").fill(server);
      await page.getByRole("button", { name: "Register", exact: true }).click();
      await expect(
        page.getByRole("dialog", { name: "Confirm registration" }),
      ).toBeHidden();
      const before = (await other.request("devices.list", {})).devices;
      expect(before.map((device) => device.name)).toContain(server);

      const code = inviteToText(
        (await other.request("invite.create", {})).invite,
      );
      await enter(second, code);
      const dialog = second.getByRole("dialog", {
        name: "This Host is already registered",
      });
      await expect(dialog).toContainText(
        "This iori-web server is already registered with this Host and shared by all browsers.",
      );
      await expect(dialog).toContainText(
        "To use iori from another browser, invite it from Settings → Browsers.",
      );
      await dialog.getByRole("button", { name: "Open this Host" }).click();
      await expect(dialog).toBeHidden();
      expect((await other.request("devices.list", {})).devices).toEqual(before);

      await add(second);
      await enter(second, code);
      await dialog
        .getByRole("button", { name: "Update address or device name" })
        .click();
      const name = dialog.getByLabel("iori-web device name");
      await expect(name).toHaveValue(server);
      await name.fill("Updated iori-web");
      await dialog.getByRole("button", { name: "Update registration" }).click();
      await expect(dialog).toBeHidden();
      expect((await other.request("devices.list", {})).devices).toEqual(
        before.map((device) =>
          device.name === server
            ? { ...device, name: "Updated iori-web" }
            : device,
        ),
      );
    } finally {
      await context.close();
    }
  },
);

test(
  "Host 登録で QR コードの読み取りを閉じて招待の貼り付けから続けられる",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page }) => {
    await register(page, app.url, "Desk");
    const scan = page.getByRole("button", { name: "Scan QR code" });
    await expect(scan).toBeVisible();
    await scan.click();
    const dialog = page.getByRole("dialog", { name: "Scan QR code" });
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("button")
      .filter({ hasText: /^(Cancel|Close)$/ })
      .click();
    await expect(dialog).toBeHidden();
    await page
      .getByRole("textbox", { name: "Host invitation code", exact: true })
      .fill(app.inviteText);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator('[data-iori-value="host-name"]')).toHaveText(
      app.hostName,
    );
  },
);

test(
  "Host の登録解除は全ブラウザへの影響を示し、使用中のブラウザだけを設定から解除できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page }) => {
    await registerHost(page, app);
    await hostSettings(page, app.hostKey, "open-devices");
    const dialog = page.getByRole("dialog", { name: "Revoke registration" });
    const revoke = { name: "Revoke registration" };
    await page
      .getByRole("listitem")
      .filter({ hasText: "This device" })
      .getByRole("button", revoke)
      .click();
    await expect(dialog).toContainText("All browsers using this iori-web");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.locator('[data-iori-action="settings-close"]').click();
    await revokeCurrentBrowser(page);
    await page.reload();
    await expect(registration(page)).toBeVisible();
  },
);

test(
  "登録解除後に新しい招待で再登録するとログイン状態を確認してから再読み込みして復帰する",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page, browser }) => {
    await registerHost(page, app);
    await settings(page);
    await page.getByRole("tab", { name: "Browsers", exact: true }).click();
    const invite = page.getByRole("button", { name: "Invite a new browser" });
    const link = page.getByLabel("Invitation link", { exact: true });
    await invite.click();
    const first = await link.inputValue();
    const context = await browser.newContext({ locale: "en-US" });
    try {
      const second = await context.newPage();
      await register(second, first, "Desk");
      await revokeCurrentBrowser(second, "register it with a new invitation");
      await invite.click();
      await expect(link).not.toHaveValue(first);
      await second
        .getByLabel("Invitation", { exact: true })
        .fill(await link.inputValue());
      await second.getByLabel("Device name").fill("Tablet");
      const events: string[] = [];
      second.on("response", (response) => {
        if (response.request().isNavigationRequest()) events.push("reload");
        if (new URL(response.url()).pathname === "/api/session")
          events.push("session");
      });
      await second
        .getByRole("button", { name: "Register", exact: true })
        .click();
      await expect(
        second.getByRole("button", { name: "Add folder", exact: true }),
      ).toBeVisible();
      expect(events.slice(0, 2)).toEqual(["session", "reload"]);
    } finally {
      await context.close();
    }
  },
);

async function openFilesTab(page: Page, name: string) {
  await page.getByRole("tab", { name, exact: true }).click({ button: "right" });
  const opened = page.context().waitForEvent("page");
  await page.getByRole("menuitem", { name: "Open in a new tab" }).click();
  const tab = await opened;
  await expect(tab).toHaveURL(
    /^https?:\/\/[^/]+\/#files-tab=[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i,
  );
  return tab;
}

test(
  "Files とファイルの各タブを独立して開き、元のタブを閉じても復元し、登録解除で閲覧を終了する",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page, context }) => {
    const name =
      "release-notes-for-the-desktop-and-mobile-applications-in-production.md";
    await repository(app.folder);
    await app.files({ [name]: "# Release notes\n" });
    await registerHost(page, app);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Files");
    await page.getByRole("treeitem", { name }).click();
    await page.getByRole("treeitem", { name: "notes.md", exact: true }).click();
    const files = await openFilesTab(page, "Files");
    await expect(
      files.getByRole("heading", { name: "Initial notes" }),
    ).toBeVisible();
    const file = await openFilesTab(page, name);
    const heading = file.getByRole("heading", { name: "Release notes" });
    await expect(heading).toBeVisible();
    await page.close();
    await file.reload();
    await expect(heading).toBeVisible();
    await file.getByRole("treeitem", { name }).click({ button: "right" });
    await expect(
      file.getByRole("menuitem", { name: "Copy path", exact: true }),
    ).toBeVisible();
    await expect(
      file.getByRole("menuitem", { name: "Send path to Terminal" }),
    ).toHaveCount(0);
    await file.keyboard.press("Escape");

    await file.setViewportSize({ width: 390, height: 844 });
    const header = file.locator('[data-iori-part="files-tab-header"]');
    await expect(header).toContainText(/release.*….*production\.md/);
    await expect(header).toContainText("main");
    await expect(header).toContainText(app.hostName);
    await header.getByRole("button").click();
    await expect(
      file.getByText(join(app.folder, name), { exact: true }),
    ).toBeVisible();

    const manager = await context.newPage();
    await manager.goto(new URL("/", app.url).href);
    await revokeCurrentBrowser(manager);
    await expect(registration(file)).toBeVisible();
    await expect(heading).toBeHidden();
    await files.reload();
    await expect(registration(files)).toBeVisible();
  },
);

test(
  "Terminal の localhost と 127.0.0.1 のリンクはブラウザのタブを増やさず Webプレビューの導入画面を開く",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page, context }) => {
    const expectOutput = observeWebTerminal(page);
    await registerHost(page, app);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Bash");
    const terminal = visibleTerminal(page);
    const screen = terminal.locator(".xterm-screen");
    for (const link of ["http://localhost:3000", "127.0.0.1:8080"]) {
      // Print each link at the top left, away from the command echo.
      await sendLine(terminal, `printf '\\033[2J\\033[H%s\\n' '${link}'`);
      await expectOutput("\x1b[H" + link);
      const position = { x: 1, y: 1 };
      // xterm checks the link again when the pointer enters a different cell.
      await screen.hover();
      await screen.hover({ position });
      await expect(screen).toHaveClass(/xterm-cursor-pointer/);
      await screen.click({ position });
      await expect(
        page.getByRole("heading", { name: "Web Preview" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: /^(Enable|Install) and open$/ }),
      ).toBeVisible();
      await expect(page.getByText(link + "/", { exact: false })).toBeVisible();
      expect(context.pages()).toHaveLength(1);
      await page.getByRole("tab", { name: "Bash", exact: true }).click();
    }
  },
);

test(
  "PC の Terminal でクリップボードを拒否されても案内から画像を選んで貼り付けられる",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page, context }) => {
    await context.grantPermissions([], { origin: new URL(app.url).origin });
    const expectOutput = observeWebTerminal(page);
    await registerHost(page, app);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Bash");
    const terminal = visibleTerminal(page);
    await sendLine(terminal, "printf 'Image %s\\n' ready; IFS= read -r image");
    await expectOutput("Image ready");
    await terminal
      .locator('[data-iori-part="terminal-viewport"]')
      .click({ button: "right" });
    const choose = { name: "Choose an image" };
    await expect(page.getByRole("menuitem", choose)).toBeEnabled();
    await page.getByRole("menuitem", { name: "Paste" }).click();
    const notice = terminal.getByRole("status").filter({
      hasText: "Allow clipboard access in your browser settings.",
    });
    const picker = page.waitForEvent("filechooser");
    await notice.getByRole("button", choose).click();
    await (
      await picker
    ).setFiles({ name: "photo.png", mimeType: "image/png", buffer: png });
    await expectOutput(".png");
    await expect(notice).toBeHidden();
  },
);

test(
  "プッシュ通知は既定でオフで、配信経路と暗号化とプレビューを有効化前に確認できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page }) => {
    await registerHost(page, app);
    await expect(
      page.getByRole("button", { name: "Add folder", exact: true }),
    ).toBeVisible();
    await settings(page);
    await page
      .getByRole("button", { name: "Notifications", exact: true })
      .click();
    const toggle = page.getByRole("switch", {
      name: "Receive push notifications in this browser",
    });
    await expect(toggle).toBeVisible();
    await expect(toggle).not.toBeChecked();
    await expect(
      page.getByText(
        /Apple, Google.*content is encrypted.*may show part of a conversation/,
      ),
    ).toBeVisible();
  },
);

test(
  "プッシュ通知のリンクを開くと対象の会話に移動して URL から通知情報を除去する",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page, context }) => {
    await registerHost(page, app);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, app.cliId);
    const id = await terminalId(visibleTerminal(page));
    await launch(page, "Files");
    await expect(visibleTerminal(page)).toHaveCount(0);

    const target = Buffer.from(
      JSON.stringify({ hostKey: app.hostKey, terminalId: id }),
    ).toString("base64url");
    const notified = await context.newPage();
    const root = new URL("/", app.url).href;
    await notified.goto(root + "#notify=" + target);
    await expect(visibleTerminal(notified)).toHaveAttribute(
      "data-iori-terminal-id",
      id,
    );
    await expect(notified).toHaveURL(root);
  },
);

test(
  "iori-web への再接続で保存に失敗した最新の配置と読み位置を自動保存する",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page }) => {
    let disconnect: (() => Promise<void>) | undefined;
    await page.routeWebSocket("**/ws", (socket) => {
      const server = socket.connectToServer();
      if (disconnect) return;
      disconnect = () => server.close();
      socket.onMessage((data) => {
        const { command, id, args } = JSON.parse(String(data));
        if (
          command === "native_save_workspace_layout" ||
          (command === "native_save_view" &&
            args.scope.startsWith("files-position:"))
        ) {
          socket.send(JSON.stringify({ id, error: "Save failed" }));
        } else server.send(data);
      });
    });
    await app.files({
      "guide.md":
        "# Guide\n\n" + "Read this first.\n\n".repeat(80) + "## Next steps\n",
    });
    await registerHost(page, app);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Files");
    await page.getByRole("treeitem", { name: "guide.md" }).click();
    const end = page.getByRole("heading", { name: "Next steps" });
    await end.scrollIntoViewIfNeeded();
    const layoutError = page.getByText(
      "Could not save this workspace layout. Retry saving.",
    );
    const positionError = page.getByText(
      "Could not save the reading position.",
    );
    await expect(layoutError).toBeVisible();
    await expect(positionError).toBeVisible();
    await disconnect!();
    await expect(layoutError).toBeHidden();
    await expect(positionError).toBeHidden();
    await page.reload();
    await expect(end).toBeInViewport();
  },
);

test(
  "アップロード中に一時的に切断しても再接続後に転送を完了できる",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page }) => {
    let disconnect!: () => Promise<void>;
    await page.routeWebSocket("**/ws", (socket) => {
      const server = socket.connectToServer();
      disconnect = () => server.close();
    });
    await registerHost(page, app);
    await mkdir(join(app.folder, "uploads"));
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Files");
    await page.route(
      "**/api/uploads/*",
      async (route) => {
        const session = page.waitForResponse("**/api/session");
        await disconnect();
        await session;
        await route.abort();
      },
      { times: 1 },
    );
    const uploads = await upload(page, "resumed upload");
    await uploads.click();
    const file = page.getByRole("treeitem", { name: "test.txt" });
    await expect(file).toBeVisible();
    await file.click();
    await expect(page.getByText("resumed upload")).toBeVisible();
  },
);

test(
  "アップロード中の再読み込みを確認し、切断後に Host の一時ファイルを削除する",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page }) => {
    await registerHost(page, app);
    const dir = join(app.folder, "uploads");
    await mkdir(dir);
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Files");
    // Hold the first HTTP chunk after the Host accepted the upload.
    await page.route("**/api/uploads/*", () => {});
    const chunk = page.waitForRequest("**/api/uploads/*");
    await upload(page, "unfinished");
    await chunk;
    expect(await readdir(dir)).toEqual([expect.stringMatching(/^\.iori-put-/)]);
    const watcher = watch(dir);
    try {
      const removed = once(watcher, "change");
      let confirmation: string | undefined;
      page.once("dialog", async (dialog) => {
        confirmation = dialog.type();
        await dialog.accept();
      });
      await page.reload();
      expect(confirmation).toBe("beforeunload");
      await removed;
      expect(await readdir(dir)).toEqual([]);
    } finally {
      watcher.close();
    }
  },
);

test(
  "iori-webで登録したHostを操作し、別のブラウザの設定と下書きを分けて登録を解除する",
  { tag: ["@desktop", "@web-only"] },
  async ({ app, page, browser }) => {
    const expectOutput = observeWebTerminal(page);
    await registerHost(page, app);
    await mkdir(join(app.folder, "uploads"));
    await openPath(page, app.folder, app.hostKey);
    await launch(page, "Bash");
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await sendLine(terminal, "printf 'WEB:%s\\n' ready");
    await expectOutput("WEB:ready");

    await launch(page, "Files");
    const sent = page.waitForResponse(
      (response) =>
        response.url().includes("/api/uploads/") &&
        response.request().method() === "POST",
    );
    const body = "Web upload";
    const uploads = await upload(page, body);
    expect((await sent).ok()).toBe(true);
    await uploads.click();
    await page.getByRole("treeitem", { name: "test.txt" }).click();
    await expect(page.getByText(body)).toBeVisible();
    expect((await download(page, "test.txt", "Download…")).toString()).toBe(
      body,
    );
    const bytes = await download(page, "uploads", "Download as ZIP…");
    const { ZipReader, Uint8ArrayReader, TextWriter } = createRequire(
      new URL("../../apps/host/package.json", import.meta.url),
    )(
      "@zip.js/zip.js",
    ) as typeof import("../../apps/host/node_modules/@zip.js/zip.js/index.js");
    const zip = new ZipReader(new Uint8ArrayReader(bytes), {
      useWebWorkers: false,
    });
    const entry = (await zip.getEntries()).find(
      (item) => item.filename === "uploads/test.txt",
    );
    expect(
      entry && !entry.directory && (await entry.getData(new TextWriter())),
    ).toBe(body);
    await zip.close();

    await page.locator(`[data-iori-terminal-row="${id}"]`).click();
    const desktop = page.viewportSize()!;
    const phone = { width: 400, height: 800 };
    await page.setViewportSize(phone);
    await page.getByRole("button", { name: "Switch to batch input" }).click();
    await draft(page).fill("first browser draft");
    await draft(page).blur();
    await page.setViewportSize(desktop);
    await settings(page);
    await theme(page).click();
    await page.getByRole("option", { name: "Dark", exact: true }).click();
    await page.getByRole("tab", { name: "Browsers", exact: true }).click();
    await page.getByRole("button", { name: "Invite a new browser" }).click();
    await expect(
      page
        .getByRole("button", { name: "Enlarge browser invitation QR code" })
        .locator("img"),
    ).toBeVisible();
    const url = await page
      .getByLabel("Invitation link", { exact: true })
      .inputValue();
    await expect(page.getByLabel("Invitation", { exact: true })).toHaveValue(
      new URLSearchParams(new URL(url).hash.slice(1)).get("invite")!,
    );

    const context = await browser.newContext({
      locale: "en-US",
      viewport: desktop,
    });
    try {
      const second = await context.newPage();
      await register(second, url, "Tablet");
      await openPath(second, app.folder, app.hostKey);
      await second.locator(`[data-iori-terminal-row="${id}"]`).click();
      await settings(second);
      await expect(theme(second)).not.toHaveText("Dark");
      await theme(second).click();
      await second.getByRole("option", { name: "Light", exact: true }).click();
      await second.locator('[data-iori-action="settings-close"]').click();
      await second.setViewportSize(phone);
      await second
        .getByRole("button", { name: "Switch to batch input" })
        .click();
      await expect(draft(second)).toHaveValue("");
      await draft(second).fill("second browser draft");
      await draft(second).blur();

      await page.reload();
      await settings(page);
      await expect(theme(page)).toHaveText("Dark");
      await page.locator('[data-iori-action="settings-close"]').click();
      await page.locator(`[data-iori-terminal-row="${id}"]`).click();
      await page.setViewportSize(phone);
      await expect(draft(page)).toHaveValue("first browser draft");
      await page.setViewportSize(desktop);
      await settings(page);
      await page.getByRole("tab", { name: "Browsers", exact: true }).click();
      await page
        .getByRole("listitem")
        .filter({ hasText: "Tablet" })
        .getByRole("button", { name: "Revoke registration" })
        .click();
      const dialog = page.getByRole("dialog", {
        name: "Revoke the registration for “Tablet”?",
      });
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/api/browsers/*/revoke", async (route) => {
        await blocked;
        await route.continue();
      });
      try {
        await dialog
          .getByRole("button", { name: "Revoke registration" })
          .click();
        await expect(
          dialog.getByRole("button", { name: "Cancel" }),
        ).toBeDisabled();
        await page.keyboard.press("Escape");
        await expect(dialog).toBeVisible();
        await page.mouse.click(1, 1);
        await expect(dialog).toBeVisible();
      } finally {
        release();
      }
      await expect(registration(second)).toBeVisible();
      await expect(page.getByText("Tablet", { exact: true })).toBeHidden();
      await expect(
        page
          .getByRole("tabpanel", { name: "Browsers" })
          .getByText("This browser", { exact: true }),
      ).toBeVisible();
    } finally {
      await context.close();
    }
  },
);
