import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openPath, launch } from "./fixtures/journeys.ts";
import type { Locator, Page } from "@playwright/test";
import {
  test,
  expect,
  registerWebBrowser,
  registerWebHost,
  type App,
} from "./fixtures/test.ts";

const desktop = { tag: ["@desktop", "@web-only"] };
const publicUrl = "https://workstation.example.ts.net:8443";
const localPort = 8792;
const allInterfacesPort = localPort;
const target = `http://127.0.0.1:${localPort}`;
const forwardingGuide =
  "Forward to this address. Keep the Host header, enable WebSockets for /ws and limit access to a trusted LAN or VPN.";
const serveCommand = `tailscale serve --bg --https=8443 ${localPort}`;
const removeCommand = "tailscale serve --https=8443 --set-path=/ off";
const button = (root: Page | Locator, name: string) =>
  root.getByRole("button", { name, exact: true });

import { releaseSource } from "./fixtures/update-source.ts";
async function openGuide(page: Page, trigger: Locator, path: string) {
  const context = page.context();
  await context.route("https://github.com/ioriapp/iori/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "" }),
  );
  const opened = context.waitForEvent("page");
  await trigger.click();
  const guide = await opened;
  await expect(guide).toHaveURL(
    new URL("https://github.com/ioriapp/iori/blob/main/guides/" + path).href,
  );
  await guide.close();
}

async function openSetup(
  page: Page,
  app: App,
  installed = false,
  sameName = false,
) {
  const host = { publicKey: app.hostKey, hostName: app.hostName };
  const browser = {
    id: "phone",
    name: "iPhone Safari",
    createdAt: Date.UTC(2026, 2, 15),
    lastUsedAt: Date.UTC(2026, 3, 15),
  };
  const state = {
    installed,
    running: installed,
    added: false,
    failAdd: false,
    funnel: false,
    matched: installed,
    shared: false,
    statusReadError: false,
    controlError: false,
    verification: "ok",
    url: publicUrl,
    ipv4Addresses: [] as string[],
    listenScope: "loopback",
    invitations: 0,
    registered: installed,
    cancelled: false,
    expired: false,
    deleteData: undefined as boolean | undefined,
  };
  const status = () => ({
    installed: state.installed,
    running: state.running,
    version: "0.1.198",
    publicUrl: state.url,
    listen:
      (state.listenScope === "loopback" ? "127.0.0.1" : "0.0.0.0") +
      ":" +
      localPort,
    bootId: "boot",
    hosts: state.added ? [host] : [],
    coLocatedHost: host,
    coLocatedHostAdded: state.added,
    controlError: state.running && state.controlError,
  });
  await releaseSource(page, app, "0.1.206", {
    installed,
    verify: () => state.verification,
    request: (method, args) => {
      switch (method) {
        case "webUi.tailscale.status":
          return {
            installed: true,
            loggedIn: true,
            ipv4Addresses: state.ipv4Addresses,
            statusReadError: state.statusReadError,
            suggestedLocalPort: localPort,
            recommendedHttpsPort: 8443,
            recommendedCommand: serveCommand,
            existingRules: [],
            otherHttpsServicesOnHost: state.shared,
            funnelOnTarget: state.funnel,
            matchedRule: state.matched
              ? {
                  publicUrl: state.url,
                  httpsPort: Number(new URL(state.url).port || 443),
                  target,
                  funnel: state.funnel,
                  persistence: "background",
                }
              : undefined,
          };
        case "webUi.setup":
        case "webUi.changeUrl":
          state.installed = state.running = true;
          state.url = String(args.publicUrl);
          state.listenScope = String(args.listenScope);
          if (args.addCoLocatedHost && !state.failAdd) state.added = true;
          return status();
        case "webUi.status":
          return status();
        case "webUi.host.add":
          if (state.failAdd) return new Error("add_failed");
          state.added = true;
          return status();
        case "webUi.start":
        case "webUi.restart":
        case "webUi.stop":
          state.running = method !== "webUi.stop";
          return status();
        case "webUi.uninstall":
          state.deleteData = Boolean(args.deleteData);
          state.installed = false;
          return { removeCommand };
        case "webUi.invite.create":
          state.invitations++;
          return {
            id: "invite",
            code: "abc",
            inviteUrl: state.url + "/#invite=abc",
            expiresAt: Date.now() + 600000,
          };
        case "webUi.invite.status":
          return state.expired
            ? { status: "expired" }
            : state.registered && state.invitations === 1
              ? { status: "registered", browser }
              : { status: "pending" };
        case "webUi.invite.cancel":
          state.cancelled = true;
          return { cancelled: true };
        case "webUi.browsers.list":
          return {
            browsers: state.registered
              ? sameName
                ? [
                    browser,
                    {
                      ...browser,
                      id: "phone2",
                      createdAt: Date.UTC(2026, 4, 15),
                      lastUsedAt: Date.UTC(2026, 5, 15),
                    },
                  ]
                : [browser]
              : [],
          };
        case "webUi.browsers.revoke":
          if (args.id === "phone2") sameName = false;
          else state.registered = false;
          return {};
        default:
          throw new Error(method);
      }
    },
  });
  await app.open(page);
  await button(page, "Settings").click();
  await page
    .getByRole("tab", { name: "Mobile and WebUI", exact: true })
    .click();
  if (installed)
    await expect(button(page, "Invite a new browser")).toBeEnabled();
  return state;
}

test(
  "ガイドを開き、自分のHTTPS URLで導入すると選んだHostが自動で追加される",
  desktop,
  async ({ page, registeredApp: app }) => {
    const state = await openSetup(page, app);
    await openGuide(
      page,
      button(page, "Open guide"),
      "self-hosted-webui.md#1-set-up-https-with-tailscale-serve",
    );
    await button(page, "Set up").click();
    await page.getByRole("tab", { name: "My HTTPS URL" }).click();
    await expect(page.getByText(target)).toBeVisible();
    await page.getByRole("radio", { name: "Another machine" }).check();
    await expect(
      page.getByText(`http://<IP>:${allInterfacesPort}`),
    ).toBeVisible();
    await expect(button(page, "Copy URL")).toHaveCount(0);
    await page.getByRole("radio", { name: "Same machine" }).check();
    const url = page.getByRole("textbox", { name: "HTTPS URL" });
    for (const value of [
      "http://home.example",
      "https://user@home.example",
      "https://home.example/path",
      "https://home.example?query",
      "https://home.example/#frag",
    ]) {
      await url.fill(value);
      await expect(button(page, "Install and invite")).toBeDisabled();
    }
    await url.fill("https://home.example");
    await expect(button(page, "Install and invite")).toBeEnabled();
    await page
      .getByRole("checkbox", { name: /I use a dedicated hostname/ })
      .check();
    await expect(button(page, "Install and invite")).toBeEnabled();
    await button(page, "Install and invite").click();
    await expect(
      page.getByRole("dialog", { name: "Register a browser" }),
    ).toContainText("https://home.example/#invite=");
    expect(state.added).toBe(true);
  },
);

test(
  "URL入力前に信頼を確認し、別のマシンからの転送を設定して同じURLで待機範囲を変更する",
  desktop,
  async ({ page, registeredApp: app }) => {
    const state = await openSetup(page, app);
    state.ipv4Addresses = ["192.0.2.12", "198.51.100.7", "192.0.2.12"];
    await button(page, "Set up").click();
    const manual = page.getByRole("tab", { name: "My HTTPS URL" });
    await manual.click();
    const trust = page.getByRole("checkbox", {
      name: /I use a dedicated hostname/,
    });
    const url = page.getByRole("textbox", { name: "HTTPS URL" });
    await expect(trust).toBeEnabled();
    await trust.check();
    await url.pressSequentially("https://home.example");
    await expect(trust).toBeChecked();
    const proxy = page.getByRole("group", { name: "Reverse proxy" });
    const same = proxy.getByRole("radio", { name: "Same machine" });
    const another = proxy.getByRole("radio", { name: "Another machine" });
    await expect(same).toBeChecked();
    await expect(page.getByText(forwardingGuide)).toBeVisible();
    await expect(button(page, "Copy URL")).toBeVisible();
    await another.check();
    await expect(page.getByText(target)).toHaveCount(0);
    await expect(page.getByText(forwardingGuide)).toBeVisible();
    for (const ip of ["192.0.2.12", "198.51.100.7"]) {
      await expect(
        page.getByText(`http://${ip}:${allInterfacesPort}`),
      ).toBeVisible();
    }
    await expect(button(page, "Copy URL")).toHaveCount(2);
    await expect(
      page.getByRole("alert").filter({ hasText: "all IPv4 addresses" }),
    ).toContainText(
      "Traffic to the forwarding address uses HTTP, so allow only the reverse proxy in the firewall.",
    );
    await url.fill("https://home.example:8443");
    await expect(trust).toBeChecked();
    await url.fill("");
    await url.fill("https://other.example");
    await expect(trust).not.toBeChecked();
    await trust.check();
    await button(page, "Install and invite").click();
    const invite = page.getByRole("dialog", { name: "Register a browser" });
    await expect(invite).toContainText("https://other.example/#invite=");
    expect(state.listenScope).toBe("all_ipv4");
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: /^WebUI / }).click();
    const details = page.getByText(`0.0.0.0:${localPort}`);
    await expect(details).toBeVisible();
    await button(page, "More actions").click();
    await page.getByRole("menuitem", { name: "Change WebUI URL…" }).click();
    await manual.click();
    await expect(another).toBeChecked();
    await trust.check();
    const save = button(
      page.getByRole("dialog", { name: "Change WebUI URL" }),
      "Save",
    );
    await expect(save).toBeDisabled();
    await same.check();
    await expect(
      page.getByText(`http://127.0.0.1:${allInterfacesPort}`),
    ).toBeVisible();
    await save.click();
    await expect(details).toHaveCount(0);
    expect(state.listenScope).toBe("loopback");
    expect(state.url).toBe("https://other.example");
  },
);

test(
  "Serveの転送先を再確認し、Funnelを拒否して別ポートではCookie共有の確認を求める",
  desktop,
  async ({ page, registeredApp: app, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const state = await openSetup(page, app);
    await button(page, "Set up").click();
    await expect(
      page
        .getByRole("tablist", { name: "How to access the WebUI" })
        .getByRole("tab", { name: "Tailscale Serve (recommended)" }),
    ).toBeVisible();
    await expect(page.getByText(serveCommand)).toBeVisible();
    await button(page, "Copy command").click();
    await page.getByRole("tab", { name: "My HTTPS URL" }).click();
    const url = page.getByRole("textbox", { name: "HTTPS URL" });
    await url.press("Control+v");
    await expect(url).toHaveValue(serveCommand);
    await page.getByRole("tab", { name: "Tailscale Serve" }).click();
    state.matched = state.funnel = true;
    await button(page, "Check again").click();
    await expect(page.getByRole("alert")).toContainText("Funnel");
    await expect(button(page, "Install and invite")).toBeDisabled();
    state.funnel = false;
    state.shared = true;
    await button(page, "Check again").click();
    await expect(page.getByText(publicUrl)).toBeVisible();
    const trust = page.getByRole("checkbox", { name: /I manage and trust/ });
    await expect(trust).not.toBeChecked();
    await expect(button(page, "Install and invite")).toBeDisabled();
    await trust.check();
    await expect(button(page, "Install and invite")).toBeEnabled();
    await trust.uncheck();
    state.url = "https://workstation.example.ts.net";
    await button(page, "Check again").click();
    await expect(page.getByText(state.url, { exact: true })).toBeVisible();
    await expect(trust).toBeVisible();
    await expect(button(page, "Install and invite")).toBeDisabled();
    await trust.check();
    await expect(button(page, "Install and invite")).toBeEnabled();
  },
);

test(
  "Tailscaleの状態を取得できないときはサインインを求めない",
  desktop,
  async ({ page, registeredApp: app }) => {
    const state = await openSetup(page, app);
    state.statusReadError = true;
    await button(page, "Set up").click();
    await expect(
      page.getByText(/Could not read the Tailscale status/),
    ).toBeVisible();
    await expect(page.getByText(/Sign in to Tailscale/)).toHaveCount(0);
    state.statusReadError = false;
    await button(page, "Check again").click();
    await expect(page.getByText(serveCommand)).toBeVisible();
  },
);

test(
  "導入直後に招待用QRコードを表示し、登録後もHost追加を再試行して登録解除できる",
  desktop,
  async ({ page, registeredApp: app }) => {
    // Record the first layout before the QR image is generated, even on a fast machine.
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        const copy = document.querySelector<HTMLButtonElement>(
          'button[aria-label="Copy link"]',
        );
        if (!copy) return;
        observer.disconnect();
        copy.dataset.initialTop = String(copy.getBoundingClientRect().top);
      });
      observer.observe(document, { subtree: true, childList: true });
    });
    const state = await openSetup(page, app);

    await button(page, "Set up").click();
    await expect(page.getByText(serveCommand)).toBeVisible();
    state.matched = true;
    await button(page, "Check again").click();
    await expect(
      page.getByRole("checkbox", { name: /Add this .* Host/ }),
    ).toHaveCount(0);
    state.failAdd = true;
    await expect(
      page.getByText(/Keep the invitation code private/),
    ).toBeVisible();
    await button(page, "Install and invite").click();
    const dialog = page.getByRole("dialog", { name: "Register a browser" });
    const qr = button(dialog, "Enlarge browser invitation QR code");
    await expect(qr).toBeVisible();
    await expect(button(page, "Enlarge URL QR code")).toHaveCount(0);
    await expect(dialog).toContainText(
      "Enter a device name on the page that opens and select Register.",
    );
    await expect(dialog).toContainText("Valid once for 10 minutes.");
    await expect(qr.locator("img")).toBeVisible();
    const copy = button(dialog, "Copy link");
    await expect(copy).toHaveAttribute(
      "data-initial-top",
      String((await copy.boundingBox())!.y),
    );
    await expect(button(dialog, "Copy invitation code")).toBeVisible();
    expect(state.invitations).toBe(1);
    await button(dialog, "Add this Host").click();
    await expect(dialog).toContainText("Could not add this Host. Try again.");
    await expect(button(dialog, "Retry")).toBeEnabled();
    await qr.click();
    const enlarged = page.getByRole("dialog", {
      name: "Invitation",
      exact: true,
    });
    await expect(enlarged).toBeVisible();
    state.registered = true;
    await expect(enlarged).toBeHidden();
    await expect(dialog).toContainText("iPhone Safari was registered.");
    await expect(
      dialog
        .locator('[data-slot="dialog-footer"]')
        .getByRole("button", { name: "Close", exact: true }),
    ).toBeFocused();
    await expect(
      page.locator('[role="tablist"]').filter({ hasText: "Available Hosts" }),
    ).toContainText("1 registered");
    await expect(dialog).not.toContainText("#invite=");
    await expect(qr).toHaveCount(0);
    await expect(dialog).toContainText("Could not add this Host. Try again.");
    state.failAdd = false;
    await button(dialog, "Retry").click();
    await expect(button(dialog, "Retry")).toHaveCount(0);
    await button(dialog, "Revoke registration").click();
    const confirm = page.getByRole("dialog", {
      name: /Revoke the registration/,
    });
    await expect(confirm).toContainText(
      "All browsers and Home Screen apps using this registration will disconnect.",
    );
    await button(confirm, "Revoke registration").click();
    await page.getByRole("tab", { name: /Available Hosts/ }).click();
    await expect(button(page, "Open Host settings")).toBeEnabled();
  },
);

test(
  "招待を閉じた後に登録が完了したら、開き直した結果画面から次のブラウザを招待できる",
  desktop,
  async ({ page, registeredApp: app }) => {
    const state = await openSetup(page, app, true);
    state.registered = false;
    const open = button(page, "Invite a new browser");
    const dialog = page.getByRole("dialog", { name: "Register a browser" });
    const qr = button(dialog, "Enlarge browser invitation QR code");
    await open.click();
    await expect(qr).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    state.registered = true;
    await open.click();
    await expect(dialog).toContainText("iPhone Safari was registered.");
    expect(state.invitations).toBe(1);
    await button(dialog, "Create a new invitation").click();
    await expect(qr).toBeVisible();
    expect(state.invitations).toBe(2);
  },
);

test(
  "未使用の招待を開き直し、取消と期限切れの後は明示的に再発行する",
  desktop,
  async ({ page, registeredApp: app }) => {
    const state = await openSetup(page, app, true);
    state.registered = false;
    await expect(
      page.getByText(/Keep the invitation code private/),
    ).toBeVisible();
    const open = button(page, "Invite a new browser");
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Register a browser" });
    const instructions = dialog.getByText(
      "Scan the QR code with your phone’s camera.",
    );
    await expect(instructions).toBeVisible();
    await page.keyboard.press("Escape");
    await open.click();
    await expect(instructions).toBeVisible();
    await expect(
      button(dialog, "Enlarge browser invitation QR code"),
    ).toBeVisible();
    await expect(button(dialog, "Copy invitation code")).toBeVisible();
    expect(state.invitations).toBe(1);
    expect(state.cancelled).toBe(false);
    await button(dialog, "Cancel invitation").click();
    await expect(dialog).toContainText("Invitation cancelled.");
    await expect(
      button(dialog, "Enlarge browser invitation QR code"),
    ).toHaveCount(0);
    expect(state.invitations).toBe(1);
    await button(dialog, "Create a new invitation").click();
    await expect(instructions).toBeVisible();
    await button(dialog, "Close").first().click();
    await expect(dialog).toHaveCount(0);
    state.expired = true;
    await open.click();
    await expect(dialog).toContainText("This invitation has expired.");
    await expect(button(dialog, "Create a new invitation")).toBeVisible();
    expect(state.invitations).toBe(2);
  },
);

test(
  "転送先が異なる場合は発行を拒否し、証明書を確認できない場合は明示したときだけ発行する",
  desktop,
  async ({ page, registeredApp: app }) => {
    const state = await openSetup(page, app, true);
    state.registered = false;
    state.verification = "redirect";
    await button(page, "Invite a new browser").click();
    const dialog = page.getByRole("dialog", { name: "Register a browser" });
    await expect(dialog).toContainText("This URL redirects");
    const issue = button(dialog, "Issue invitation code");
    await expect(issue).toHaveCount(0);
    state.verification = "tls_error";
    await button(dialog, "Check again").click();
    await expect(dialog).toContainText("Check the HTTPS certificate");
    await expect(button(dialog, "Change WebUI URL…")).toBeEnabled();
    expect(state.invitations).toBe(0);
    await issue.click();
    await expect(
      button(dialog, "Enlarge browser invitation QR code"),
    ).toBeVisible();
    expect(state.invitations).toBe(1);
  },
);

test(
  "管理通信に失敗しても再確認・再起動・停止・アンインストールを選べる",
  desktop,
  async ({ page, registeredApp: app }) => {
    const state = await openSetup(page, app, true);
    await page.getByRole("tab", { name: /^WebUI / }).click();
    state.controlError = true;
    await button(page, "Restart").click();
    const warning = page
      .getByRole("alert")
      .filter({ hasText: "Could not check the WebUI status." });
    await expect(button(warning, "Retry")).toBeVisible();
    await expect(button(page, "Restart")).toBeEnabled();
    await button(page, "More actions").click();
    await page.getByRole("menuitem", { name: "Uninstall…" }).click();
    const dialog = page.getByRole("dialog", { name: "Uninstall the WebUI?" });
    await expect(button(dialog, "Uninstall")).toBeEnabled();
    await button(dialog, "Cancel").click();
    await expect(button(page, "More actions")).toBeFocused();
    await button(page, "Stop").click();
    await expect(button(page, "Start")).toBeEnabled();
    await expect(warning).toHaveCount(0);
  },
);

test(
  "構成図は左右・Home・End キーで移動し、起動停止とデータを残す撤去ができる",
  { tag: ["@desktop", "@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const state = await openSetup(page, app, true);
    const browsers = page.getByRole("tab", { name: /Browsers.*registered/ });
    await expect(browsers).toHaveAttribute("aria-selected", "true");
    await browsers.press("End");
    await expect(button(page, "Add this Host")).toBeVisible();
    await button(page, "Add this Host").click();
    await expect(
      page.getByText("On the same machine as the WebUI"),
    ).toBeVisible();
    await page.getByRole("tab", { name: /Available Hosts/ }).press("Home");
    await expect(browsers).toBeFocused();
    await browsers.press("ArrowRight");
    await button(page, "Stop").click();
    await button(page, "Start").click();
    await expect(button(page, "Restart")).toBeEnabled();
    await button(page, "Check connection").click();
    await button(page, "More actions").click();
    await page.getByRole("menuitem", { name: "Uninstall…" }).click();
    const dialog = page.getByRole("dialog", { name: "Uninstall the WebUI?" });
    await expect(button(dialog, "Cancel")).toBeFocused();
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await button(dialog, "Uninstall").click();
    await expect(page.getByText(removeCommand)).toBeVisible();
    expect(state.deleteData).toBe(false);
  },
);

test(
  "同名のブラウザを日時で区別し、選択した登録だけを解除する",
  desktop,
  async ({ page, registeredApp: app }) => {
    await openSetup(page, app, true, true);
    const phones = page.getByText("iPhone Safari", { exact: true });
    await expect(phones).toHaveCount(2);
    await button(page, "Revoke registration").nth(1).click();
    const dialog = page.getByRole("dialog", {
      name: /Revoke the registration for “iPhone Safari”/,
    });
    await button(dialog, "Cancel").click();
    await expect(button(page, "Revoke registration").nth(1)).toBeFocused();
    await button(page, "Revoke registration").nth(1).click();
    await expect(dialog).toContainText("Registered at May");
    await expect(dialog).toContainText("Last used Jun");
    await button(dialog, "Revoke registration").click();
    await expect(phones).toHaveCount(1);
    await expect(page.getByText(/Registered at Mar/)).toBeVisible();
  },
);

test(
  "管理Hostの切断時も構成図と接続確認の操作を残す",
  desktop,
  async ({ page, registeredApp: app }) => {
    const state = await openSetup(page, app, true);
    state.registered = false;
    const diagram = page.getByRole("tablist", { name: "WebUI connections" });
    await expect(diagram.getByRole("tab")).toHaveCount(3);
    await expect(
      diagram.getByRole("tab", { name: /Browsers.*registered/ }),
    ).toBeVisible();
    const invite = button(page, "Invite a new browser");
    await invite.click();
    await expect(button(page, "Copy invitation code")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(invite).toBeFocused();
    await app.host.stop();
    await expect(
      diagram.getByRole("tab", { name: /WebUI.*Offline/ }),
    ).toBeVisible();
    await expect(
      page.getByText("Check the connection in Host settings."),
    ).toBeVisible();
    await button(page, "Open Host settings").click();
    await expect(
      page.getByRole("tab", { name: "Host", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
  },
);

test.describe("モバイルとWebUIのHost一覧", () => {
  test.use({ locale: "ja-JP" });

  async function openHosts(page: Page, app: App, legacy: string[]) {
    await releaseSource(page, app, "1.0.0", {
      legacy,
      hostVersion: "0.1.206",
      request: (method) => {
        if (method === "webUi.tailscale.status")
          return {
            installed: false,
            loggedIn: false,
            existingRules: [],
            otherHttpsServicesOnHost: false,
            funnelOnTarget: false,
            suggestedLocalPort: localPort,
            recommendedHttpsPort: 8443,
          };
        throw new Error(method);
      },
    });
    await app.open(page);
    await button(page, "設定").click();
    await page.getByRole("tab", { name: "モバイルとWebUI" }).click();
    return page
      .locator("section")
      .filter({
        has: page.getByRole("heading", {
          name: "WebUIを有効にするHostを選ぶ",
        }),
      })
      .last();
  }

  async function hostAction(
    page: Page,
    section: Locator,
    name: string,
    description: string,
    action: string,
  ) {
    const labelText = section.getByText(name, { exact: true });
    await expect(labelText).toBeVisible();
    const row = section
      .locator("div")
      .filter({
        has: page.getByText(name, { exact: true }),
        hasText: description,
      })
      .filter({ has: page.getByRole("button", { name: action, exact: true }) })
      .last();
    await expect(row).toBeVisible();
    const control = button(row, action);
    await expect(control).toBeVisible();
    const label = await labelText.boundingBox();
    const target = await control.boundingBox();
    expect(target!.x).toBeGreaterThanOrEqual(label!.x + label!.width);
    expect(target!.y).toBeLessThan(label!.y + label!.height + 24);
    return control;
  }

  const hint = "0.1.206 · Hostを更新するとここからWebUIを管理できます。";

  test(
    "複数の旧Hostを更新へ案内し、別のサーバーへの手動インストール手順を開ける",
    desktop,
    async ({ page, registeredApp: app }) => {
      const second = await app.addHost();
      await second.request("host.name.set", { name: "Build Server" });
      await app.registerHost(second);
      const section = await openHosts(page, app, [app.hostKey, second.hostKey]);
      await expect(
        section.getByRole("button", { name: "更新を開く", exact: true }),
      ).toHaveCount(2);
      for (const name of [app.hostName, "Build Server"]) {
        await hostAction(page, section, name, hint, "更新を開く");
      }
      await expect(button(page, "セットアップ")).toHaveCount(0);
      const manual = page
        .locator("section")
        .filter({
          has: page.getByRole("heading", { name: "別のサーバーで使う" }),
        })
        .last();
      await openGuide(
        page,
        button(manual, "ガイドを開く"),
        "self-hosted-webui.ja.md#1-tailscale-serve-で-https-を設定する",
      );
    },
  );

  test(
    "対応済み・旧バージョン・オフラインの各Hostから該当する設定を開ける",
    desktop,
    async ({ page, registeredApp: app }) => {
      const old = await app.addHost();
      const offline = await app.addHost();
      await old.request("host.name.set", { name: "Build Server" });
      await offline.request("host.name.set", { name: "Laptop" });
      await app.registerHost(old);
      await app.registerHost(offline);
      await offline.stop();
      const section = await openHosts(page, app, [old.hostKey]);
      await expect(section.getByRole("button")).toHaveCount(3);
      const setup = await hostAction(
        page,
        section,
        app.hostName,
        (await app.request("host.info", {})).version!,
        "セットアップ",
      );
      const update = await hostAction(
        page,
        section,
        "Build Server",
        hint,
        "更新を開く",
      );
      const settings = await hostAction(
        page,
        section,
        "Laptop",
        "オフライン",
        "Hostの設定を開く",
      );
      await setup.click();
      await expect(
        page.getByRole("dialog", { name: "WebUIのセットアップ" }),
      ).toContainText(app.hostName);
      await page.keyboard.press("Escape");
      await update.click();
      await expect(page.getByRole("tab", { name: /^更新/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(
        page
          .locator("[data-iori-update-host]")
          .filter({ hasText: "Build Server" }),
      ).toBeFocused();
      await page.getByRole("tab", { name: "モバイルとWebUI" }).click();
      await settings.click();
      await expect(
        page.getByRole("tab", { name: "Host", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      await expect(
        page
          .getByRole("navigation", { name: "設定" })
          .getByRole("button", { name: /Laptop/ }),
      ).toHaveAttribute("aria-current", "page");
    },
  );
});

test(
  "Host更新成功と同居WebUIの失敗・復元を分けて表示する",
  desktop,
  async ({ page, registeredApp: app }) => {
    await releaseSource(page, app, "1.0.0", {
      installed: true,
      status: () => ({ installed: true, running: true, version: "0.1.198" }),
      request: () => {
        throw new Error("Unexpected WebUI request");
      },
      hostUpdate: (operationId) => ({
        operationId,
        kind: "update",
        phase: "succeeded",
        completed: ["host"],
        webUiError: "verification",
        webUiRestored: true,
      }),
    });
    await app.open(page);
    await button(page, "Settings").click();
    await page.getByRole("tab", { name: /^Updates/ }).click();
    await button(page, "Update").click();
    const result = page.getByRole("alert").filter({ hasText: "Host updated." });
    await expect(result).toContainText("Could not update the WebUI.");
    await expect(result).toContainText(
      "The previous WebUI version was restored.",
    );
  },
);

test.describe("WebUI", () => {
  test.use({ selfHostedWeb: true });

  test(
    "自己更新前にFilesの保存が失敗したら編集を保持し、保存後だけ再読み込みする",
    desktop,
    async ({ app, page }) => {
      let fail = true;
      let applied: string | undefined;
      await page.routeWebSocket("**/ws", (socket) => {
        const server = socket.connectToServer();
        socket.onMessage((data) => {
          const { id, command, args } = JSON.parse(String(data));
          if (
            fail &&
            command === "native_request" &&
            JSON.parse(args.json).method === "files.write"
          )
            socket.send(JSON.stringify({ id, error: "Save failed" }));
          else server.send(data);
        });
      });
      await page.route("**/api/updates/*", async (route) => {
        if (route.request().url().endsWith("/apply")) {
          applied = await readFile(join(app.folder, "note.txt"), "utf8");
        }
        await route.fulfill({
          json: {
            version: applied ? "1.0.0" : "0.1.198",
            installMode: "service",
            channel: "stable",
            canSelfUpdate: true,
            latest: "1.0.0",
            updateAvailable: !applied,
            phase: applied ? "succeeded" : "idle",
            channels: { stable: { version: "1.0.0" } },
          },
        });
      });
      await app.files({ "note.txt": "Original" });
      await registerWebHost(page, app);
      await openPath(page, app.folder, app.hostKey);
      await launch(page, "Files");
      await page.getByRole("treeitem", { name: "note.txt" }).click();
      const content = page.locator(
        '[data-iori-view="file-editor"] .cm-content',
      );
      await expect(content).toHaveText("Original");
      await content.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" changed");
      await expect(
        page.locator('[data-iori-part="file-save-error"]'),
      ).toBeVisible();
      await button(page, "Settings").click();
      await page.getByRole("tab", { name: /^Updates/ }).click();
      await page
        .locator('[data-iori-view="client-update"]')
        .getByRole("button", { name: "Update", exact: true })
        .click();
      const dialog = page.getByRole("dialog", { name: "Save changes?" });
      await expect(button(dialog, "Cancel")).toBeFocused();
      await expect(button(dialog, "Don't save")).toBeVisible();
      await button(dialog, "Save").click();
      await expect(dialog.getByRole("alert")).toContainText("Could not save.");
      expect(applied).toBeUndefined();
      fail = false;
      await button(dialog, "Save").click();
      await expect(page.getByRole("tab", { name: /^Updates/ })).toBeHidden();
      await expect(button(page, "Settings")).toBeVisible();
      expect(applied).toBe("Original changed");
    },
  );

  test(
    "バナーから開いた再読み込み確認をキャンセルするとバナーのボタンへフォーカスが戻る",
    desktop,
    async ({ app, page }) => {
      let versionMismatch = false;
      let activeSocket: { close: () => void } | undefined;
      await page.routeWebSocket("**/ws", (socket) => {
        activeSocket = socket;
        const server = socket.connectToServer();
        socket.onMessage((data) => {
          const { id, command, args } = JSON.parse(String(data));
          if (
            command === "native_request" &&
            JSON.parse(args.json).method === "files.write"
          )
            socket.send(JSON.stringify({ id, error: "Save failed" }));
          else server.send(data);
        });
        server.onMessage((data) => {
          const msg = JSON.parse(String(data));
          if (versionMismatch && msg.type === "hello") {
            socket.send(
              JSON.stringify({
                ...msg,
                version: "9.9.9",
                protocolVersion: 999,
              }),
            );
            return;
          }
          socket.send(data);
        });
      });
      await app.files({ "note.txt": "Original" });
      await registerWebHost(page, app);
      await openPath(page, app.folder, app.hostKey);
      await launch(page, "Files");
      await page.getByRole("treeitem", { name: "note.txt" }).click();
      const content = page.locator(
        '[data-iori-view="file-editor"] .cm-content',
      );
      await expect(content).toHaveText("Original");
      await content.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" draft");
      await expect(
        page.locator('[data-iori-part="file-save-error"]'),
      ).toBeVisible();
      versionMismatch = true;
      activeSocket?.close();
      const reloadBanner = page
        .getByRole("alert")
        .getByRole("button", { name: "Reload page", exact: true });
      await expect(reloadBanner).toBeVisible();
      await reloadBanner.click();
      const confirmDialog = page.getByRole("dialog", { name: "Reload page?" });
      await expect(button(confirmDialog, "Cancel")).toBeFocused();
      await button(confirmDialog, "Cancel").click();
      await expect(reloadBanner).toBeFocused();
      await reloadBanner.click();
      await expect(confirmDialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(reloadBanner).toBeFocused();
    },
  );

  const both = { tag: ["@desktop", "@phone", "@web-only"] };
  async function openWebUpdates(
    page: Page,
    app: App,
    installMode: "service" | "docker",
  ) {
    const calls: string[] = [];
    await page.route("**/api/updates/*", (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      calls.push(path);
      if (path.endsWith("/apply"))
        return route.fulfill({ status: 403, json: { error: "forbidden" } });
      return route.fulfill({
        json: {
          version: "0.1.198",
          installMode,
          channel: "stable",
          canSelfUpdate: installMode === "service",
          latest: "0.1.206",
          updateAvailable: true,
          dockerVersion: "0.1.206",
          phase: "idle",
          channels: { stable: { version: "0.1.206" } },
        },
      });
    });
    await registerWebBrowser(page, app.url, "Desk");
    await button(page, "Settings").click();
    await page.getByRole("tab", { name: "Browsers", exact: true }).click();
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: "Desk" })
        .getByText("This browser", { exact: true }),
    ).toBeVisible();
    await page.getByRole("tab", { name: /^Updates/ }).click();
    await expect(page.getByText("This WebUI")).toBeVisible();
    return calls;
  }

  test(
    "このブラウザを識別し、Docker と単体バイナリの更新方法を切り替える",
    both,
    async ({ page, app }) => {
      const calls = await openWebUpdates(page, app, "docker");
      await page.getByRole("tab", { name: "Browsers", exact: true }).click();
      const revoke = button(page, "Revoke registration");
      await revoke.click();
      await button(
        page.getByRole("dialog", {
          name: "Revoke this browser’s registration?",
        }),
        "Cancel",
      ).click();
      await expect(revoke).toBeFocused();
      await page.getByRole("tab", { name: /^Updates/ }).click();
      await button(page, "Update instructions").click();
      await expect(page.getByText(/docker compose pull/)).toBeVisible();
      await page.getByRole("tab", { name: "Standalone binary" }).click();
      await expect(button(page, "Copy")).toBeEnabled();
      await openGuide(
        page,
        button(page, "Open guide"),
        "self-hosted-webui.md#update-iori-web",
      );
      expect(calls).not.toContain("/api/updates/apply");
      await page.keyboard.press("Escape");
      await expect(button(page, "Update instructions")).toBeFocused();
    },
  );

  test(
    "サービスの更新を拒否された時は、失敗した行から再試行できる",
    both,
    async ({ page, app }) => {
      await openWebUpdates(page, app, "service");
      await button(page, "Update").click();
      await expect(
        page
          .getByRole("alert")
          .filter({ hasText: "Access to iori-web was denied" }),
      ).toBeVisible();
      await expect(button(page, "Retry")).toBeEnabled();
    },
  );

  test(
    "サービス再起動中の一時的な通信失敗後も更新を再送せず、新版に再接続する",
    both,
    async ({ page, app }) => {
      await openWebUpdates(page, app, "service");
      let requests = 0;
      let reconnecting = true;
      const data = {
        version: "0.1.198",
        installMode: "service",
        channel: "stable",
        canSelfUpdate: true,
        latest: "0.1.206",
        updateAvailable: true,
        phase: "restarting",
        channels: { stable: { version: "0.1.206" } },
      };
      await page.route("**/api/updates/apply", (route) => {
        requests++;
        return route.fulfill({ json: data });
      });
      await page.route("**/api/updates/status", (route) => {
        if (reconnecting) {
          reconnecting = false;
          return route.fulfill({ status: 503 });
        }
        return route.fulfill({
          json: {
            ...data,
            phase: "succeeded",
            version: data.latest,
            updateAvailable: false,
          },
        });
      });
      await button(page, "Update").click();
      await expect(
        page.getByText("Reconnecting…", { exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("tab", { name: /^Updates/ })).toBeHidden();
      await expect(button(page, "Settings")).toBeVisible();
      expect(requests).toBe(1);
    },
  );

  test(
    "同居Hostの一時切断中もThis WebUI行を増やさず固定順を保つ",
    desktop,
    async ({ page, app }) => {
      const origin = new URL(app.url).origin;
      const webUiVersion = "0.1.198";
      const latestVersion = "0.1.209";
      const webPublicKey = "ab".repeat(32);
      const second = await app.addHost();
      const connections = new Map<string, string>();
      await page.routeWebSocket("**/ws", (socket) => {
        const server = socket.connectToServer();
        socket.onMessage((data) => {
          const message = JSON.parse(String(data)) as {
            id?: number;
            command?: string;
            args?: { connectionId?: string; json?: string };
          };
          if (message.command === "native_request" && message.args?.json) {
            const request = JSON.parse(message.args.json) as {
              method?: string;
            };
            if (
              request.method === "webUi.status" &&
              message.args.connectionId &&
              connections.get(message.args.connectionId) === app.hostKey
            ) {
              socket.send(
                JSON.stringify({
                  id: message.id,
                  result: JSON.stringify({
                    ok: true,
                    result: {
                      installed: true,
                      running: true,
                      version: webUiVersion,
                      publicUrl: origin,
                      webPublicKey,
                      hosts: [],
                    },
                  }),
                }),
              );
              return;
            }
          }
          server.send(data);
        });
        server.onMessage((data) => {
          const message = JSON.parse(String(data)) as {
            event?: string;
            payload?: {
              connectionId?: string;
              subscriptionId?: string;
              json?: string;
            };
          };
          if (message.event === "native://stream" && message.payload?.json) {
            const event = JSON.parse(message.payload.json) as {
              type?: string;
              host?: { publicKey?: string; coLocatedWebUi?: unknown };
            };
            if (
              event.type === "snapshot" &&
              event.host?.publicKey &&
              message.payload.connectionId
            ) {
              connections.set(
                message.payload.connectionId,
                event.host.publicKey,
              );
              if (event.host.publicKey === app.hostKey) {
                event.host.coLocatedWebUi = {
                  installed: true,
                  running: true,
                  version: webUiVersion,
                  publicUrl: origin,
                };
                message.payload.json = JSON.stringify(event);
                socket.send(JSON.stringify(message));
                return;
              }
            }
          }
          socket.send(data);
        });
      });
      await page.route("**/api/updates/*", (route) =>
        route.fulfill({
          json: {
            version: webUiVersion,
            installMode: "service",
            canSelfUpdate: true,
            channel: "stable",
            latest: latestVersion,
            updateAvailable: true,
            dockerVersion: null,
            notesUrl: null,
            phase: "idle",
            error: null,
            lastCheckedAt: null,
            operationId: null,
            channels: { stable: { version: latestVersion } },
            webPublicKey,
          },
        }),
      );
      await registerWebHost(page, app);
      await expect(
        page.getByRole("button", { name: / Connected$/ }),
      ).toBeVisible();
      await button(page, "Settings").click();
      await page.getByRole("tab", { name: "Host", exact: true }).click();
      await button(page, "Add Host").click();
      await page
        .getByRole("textbox", { name: "Host invitation code", exact: true })
        .fill(second.inviteText);
      await button(page, "Continue").click();
      await expect(page.locator('[data-iori-value="host-name"]')).toHaveText(
        second.hostName,
      );
      await button(page, "Register").click();
      await expect(
        page.getByRole("dialog", { name: "Confirm registration" }),
      ).toBeHidden();
      await expect(
        page.getByRole("button", { name: / Connected$/ }),
      ).toHaveCount(2);
      await button(page, "Settings").click();
      await page.getByRole("tab", { name: /^Updates/ }).click();
      const rows = page.locator("[data-iori-update-host]");
      const expectRows = async () => {
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0)).toHaveAttribute(
          "data-iori-update-host",
          app.hostKey,
        );
        await expect(rows.nth(1)).toHaveAttribute(
          "data-iori-update-host",
          second.hostKey,
        );
        await expect(rows.nth(0)).toContainText("Host · WebUI");
        await expect(page.getByText("This WebUI", { exact: true })).toHaveCount(
          0,
        );
      };
      await expectRows();
      const colocatedRow = page.locator(
        `[data-iori-update-host="${app.hostKey}"]`,
      );
      await app.host.stop();
      await expect(colocatedRow).toContainText("Offline");
      await expectRows();
      await app.host.start();
      await expect(colocatedRow).not.toContainText("Offline");
      await expectRows();
    },
  );
});
