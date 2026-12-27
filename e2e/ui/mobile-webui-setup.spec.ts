import type { Locator, Page } from "@playwright/test";
import { test, expect, registerWebBrowser, type App } from "./fixtures/test.ts";

const desktop = { tag: ["@desktop", "@web-only"] };
const publicUrl = "https://workstation.example.ts.net:8443";
const localPort = 8792;
const target = `http://127.0.0.1:${localPort}`;
const serveCommand = `tailscale serve --bg --https=8443 ${localPort}`;
const removeCommand = "tailscale serve --https=8443 --set-path=/ off";
const button = (root: Page | Locator, name: string) =>
  root.getByRole("button", { name, exact: true });

async function openSetup(page: Page, app: App, installed = false) {
  const host = {
    publicKey: app.hostKey,
    hostName: "Workstation",
    connectionScope: "loopback",
  };
  const browser = {
    id: "phone",
    name: "iPhone Safari",
    createdAt: Date.UTC(2026, 2, 15),
    lastUsedAt: Date.UTC(2026, 3, 15),
  };
  const state = {
    installed,
    running: installed,
    updated: false,
    added: false,
    funnel: false,
    matched: installed,
    shared: false,
    statusReadError: false,
    controlError: false,
    sameName: false,
    verification: "ok",
    url: publicUrl,
    invitations: 0,
    registered: installed,
    cancelled: false,
  };
  function reply(command: string, args: Record<string, unknown>) {
    switch (command) {
      case "status":
        return {
          supported: true,
          installed: state.installed,
          running: state.running,
          controlError: state.running && state.controlError,
          version: state.installed
            ? state.updated
              ? "0.1.200"
              : "0.1.199"
            : undefined,
          clientVersion: "0.1.200",
          updateAvailable: state.installed && !state.updated,
          publicUrl: state.installed ? state.url : undefined,
          listen: state.installed ? `127.0.0.1:${localPort}` : undefined,
          manualInstallDetected: true,
          localHost: host,
          hosts: state.added ? [host] : [],
        };
      case "tailscale_status":
        return {
          installed: true,
          loggedIn: !state.statusReadError,
          statusReadError: state.statusReadError,
          dnsName: new URL(publicUrl).hostname,
          suggestedLocalPort: localPort,
          recommendedHttpsPort: 8443,
          recommendedCommand: serveCommand,
          existingRules: [],
          otherHttpsServicesOnHost: state.shared,
          funnelOnTarget: state.funnel,
          matchedRule:
            state.matched && (state.installed || args.localPort === localPort)
              ? {
                  publicUrl: state.url,
                  httpsPort: Number(new URL(state.url).port || 443),
                  target,
                  funnel: state.funnel,
                }
              : undefined,
        };
      case "install":
        state.url = String(args.publicUrl);
        state.installed = state.running = args.localPort === localPort;
        break;
      case "add_local_host":
        state.added = state.running;
        return { host, alreadyRegistered: false };
      case "verify_url":
        return state.verification;
      case "invite_create": {
        const code = `abcDEFghij0123456789abcdef0123456789abCde_${++state.invitations}`;
        return {
          id: code,
          code,
          inviteUrl: `${state.url}/#invite=${code}`,
          expiresAt: Date.now() + 600000,
        };
      }
      case "invite_status":
        return state.registered
          ? { status: "registered", browser }
          : { status: "pending" };
      case "invite_cancel":
        state.cancelled = !!args.id;
        return { cancelled: state.cancelled };
      case "browsers_list":
        if (state.sameName)
          return [
            browser,
            {
              ...browser,
              id: "tablet",
              createdAt: Date.UTC(2026, 4, 15),
              lastUsedAt: Date.UTC(2026, 5, 15),
            },
          ];
        return state.registered ? [browser] : [];
      case "browsers_revoke":
        state.registered = args.id !== browser.id;
        return !state.registered;
      case "update":
        state.updated = true;
        break;
      case "stop":
        state.running = false;
        break;
      case "start":
        state.running = true;
        break;
      case "restart":
        state.running = true;
        state.verification = "ok";
        break;
      case "uninstall":
        state.running = state.installed = false;
        return args.deleteData === false ? { removeCommand } : {};
      default:
        throw new Error(command);
    }
  }
  const bridgeUrl = new URL(app.url).searchParams.get("iori-bridge")!;
  await page.routeWebSocket(bridgeUrl, (socket) => {
    const bridge = socket.connectToServer();
    socket.onMessage((message) => {
      const { id, command, args } = JSON.parse(String(message)) as {
        id: number;
        command: string;
        args: Record<string, unknown>;
      };
      if (command.startsWith("native_web_setup_")) {
        socket.send(
          JSON.stringify({
            id,
            result: reply(command.slice("native_web_setup_".length), args),
          }),
        );
      } else bridge.send(message);
    });
    bridge.onMessage((message) => socket.send(message));
  });
  await app.open(page);
  await button(page, "Settings").click();
  await button(page, "Mobile and WebUI").click();
  return state;
}

test(
  "HostがないPCから別サーバーのガイドを開き、自分のHTTPS URLを指定できる",
  desktop,
  async ({ page, app }) => {
    await openSetup(page, app);
    await expect(
      page.getByText(/A manual installation was found/),
    ).toBeVisible();
    await page
      .context()
      .route("**/guides/self-hosted-webui.md*", (route) =>
        route.fulfill({ body: "" }),
      );
    for (const [label, anchor] of [
      ["Tailscale Serve", "#1-set-up-https-with-tailscale-serve"],
      ["Docker Compose", "#docker-compose"],
    ]) {
      const opened = page.context().waitForEvent("page");
      await button(page, label).click();
      const guide = await opened;
      await expect(guide).toHaveURL(
        new RegExp("guides/self-hosted-webui.md" + anchor + "$"),
      );
      await guide.close();
    }
    await button(page, "Set up WebUI on this PC…").click();
    await page.getByRole("tab", { name: "My HTTPS URL" }).click();
    await expect(page.getByText(target)).toBeVisible();
    const url = page.getByRole("textbox", { name: "HTTPS URL" });
    for (const value of [
      "http://home.example",
      "https://user@home.example",
      "https://home.example/path",
      "https://home.example?query",
      "https://home.example/#frag",
    ]) {
      await url.fill(value);
      await expect(button(page, "Install")).toBeDisabled();
    }
    await url.fill("https://home.example");
    await expect(button(page, "Install")).toBeEnabled();
    await button(page, "Install").click();
    await expect(
      page.getByRole("dialog", { name: "Add to Home Screen" }),
    ).toContainText("https://home.example");
  },
);

test.describe("WebUI", () => {
  test.use({ selfHostedWeb: true });

  test(
    "WebUIの設定にブラウザを表示し、PC用のセットアップを表示しない",
    desktop,
    async ({ page, app }) => {
      await registerWebBrowser(page, app.url, "Desk");
      await button(page, "Settings").click();
      await expect(button(page, "Browsers")).toBeVisible();
      await expect(button(page, "Mobile and WebUI")).toHaveCount(0);
    },
  );
});

test(
  "Serveの転送先を再確認し、Funnelを拒否して別ポートではCookie共有の確認を求める",
  desktop,
  async ({ page, app, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const state = await openSetup(page, app);
    await button(page, "Set up WebUI on this PC…").click();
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
    await expect(button(page, "Install")).toBeDisabled();
    state.funnel = false;
    state.shared = true;
    await button(page, "Check again").click();
    await expect(page.getByText(publicUrl)).toBeVisible();
    const trust = page.getByRole("checkbox", { name: /I manage and trust/ });
    await expect(trust).not.toBeChecked();
    await expect(button(page, "Install")).toBeDisabled();
    await trust.check();
    await expect(button(page, "Install")).toBeEnabled();
    await trust.uncheck();
    state.url = "https://workstation.example.ts.net";
    await button(page, "Check again").click();
    await expect(page.getByText(state.url, { exact: true })).toBeVisible();
    await expect(trust).toBeVisible();
    await expect(button(page, "Install")).toBeDisabled();
    await trust.check();
    await expect(button(page, "Install")).toBeEnabled();
  },
);

test(
  "Tailscaleの状態を取得できないときはサインインを求めない",
  desktop,
  async ({ page, app }) => {
    const state = await openSetup(page, app);
    state.statusReadError = true;
    await button(page, "Set up WebUI on this PC…").click();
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
  "Hostを選んで導入し、ホーム画面用QRの後に招待を発行して登録完了と登録解除を確認する",
  desktop,
  async ({ page, registeredApp: app }) => {
    const state = await openSetup(page, app);
    await button(page, "Set up WebUI on this PC…").click();
    await expect(page.getByText(serveCommand)).toBeVisible();
    state.matched = true;
    await button(page, "Check again").click();
    const add = page.getByRole("checkbox", { name: /Add this PC’s Host/ });
    await expect(add).not.toBeChecked();
    await add.check();
    await button(page, "Install").click();
    await expect(button(page, "Enlarge URL QR code")).toBeVisible();
    expect(state.invitations).toBe(0);
    await button(page, "Issue invitation code").click();
    await expect(
      page.getByText(/In iori opened from the Home Screen/),
    ).toBeVisible();
    await expect(
      button(page, "Enlarge browser invitation QR code"),
    ).toBeVisible();
    await button(page, "Back").click();
    await button(page, "Continue").click();
    await expect(button(page, "Copy invitation code")).toBeVisible();
    expect(state.invitations).toBe(1);
    state.registered = true;
    const dialog = page.getByRole("dialog", { name: "Register a browser" });
    await expect(dialog).toContainText("iPhone Safari was registered.");
    await button(dialog, "Revoke registration").click();
    await button(
      page.getByRole("dialog", { name: /Revoke the registration/ }),
      "Revoke registration",
    ).click();
    await expect(button(page, "Open Devices")).toBeEnabled();
  },
);

test(
  "ブラウザ用の案内と未使用の招待を開き直して取り消す",
  desktop,
  async ({ page, app }) => {
    const state = await openSetup(page, app, true);
    state.registered = false;
    await button(page, "Invite a new browser").click();
    await button(page, "Use in browser").click();
    const dialog = page.getByRole("dialog", { name: "Register a browser" });
    const instructions = dialog.getByText(
      "Scan the QR code with your phone’s camera and register on the page that opens.",
    );
    await expect(instructions).toBeVisible();
    await expect(
      dialog.getByText(/In iori opened from the Home Screen/),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await button(page, "Invite a new browser").click();
    await expect(instructions).toBeVisible();
    await expect(
      button(dialog, "Enlarge browser invitation QR code"),
    ).toBeVisible();
    await expect(button(dialog, "Copy invitation code")).toBeVisible();
    expect(state.invitations).toBe(1);
    await button(page, "Cancel invitation").click();
    await expect(dialog).toContainText("Invitation cancelled.");
    await expect(
      button(page, "Enlarge browser invitation QR code"),
    ).toHaveCount(0);
    await button(dialog, "Create a new invitation").click();
    await expect(instructions).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    state.registered = true;
    await button(page, "Invite a new browser").click();
    await expect(button(page, "Use in browser")).toBeVisible();
  },
);

test(
  "同名のブラウザを登録日時と最終使用日時で区別して登録解除を確認する",
  desktop,
  async ({ page, app }) => {
    const state = await openSetup(page, app, true);
    state.sameName = true;
    await button(page, "Reload").click();
    const phones = page
      .getByRole("listitem")
      .filter({ hasText: "iPhone Safari" });
    await expect(phones).toHaveCount(2);
    await button(
      phones.filter({ hasText: "May" }),
      "Revoke registration",
    ).click();
    const dialog = page.getByRole("dialog", {
      name: /Revoke the registration for “iPhone Safari”/,
    });
    await expect(dialog).toContainText("Registered at May");
    await expect(dialog).toContainText("Last used Jun");
  },
);

test(
  "管理通信に失敗しても再確認・再起動・停止・アンインストールを選べる",
  desktop,
  async ({ page, app }) => {
    const state = await openSetup(page, app, true);
    state.controlError = true;
    await button(page, "Restart").click();
    const warning = page
      .getByRole("alert")
      .filter({ hasText: "Could not check the WebUI status." });
    await expect(button(warning, "Check again")).toBeVisible();
    await expect(button(page, "Restart")).toBeEnabled();
    await button(page, "More actions").click();
    await page.getByRole("menuitem", { name: "Uninstall…" }).click();
    const dialog = page.getByRole("dialog", { name: "Uninstall the WebUI?" });
    await expect(button(dialog, "Uninstall")).toBeEnabled();
    await button(dialog, "Cancel").click();
    await button(page, "Stop").click();
    await expect(button(page, "Start")).toBeEnabled();
    await expect(warning).toHaveCount(0);
  },
);

test(
  "WebUIの更新、停止、起動、再起動、URL確認、登録解除とデータを残すアンインストール",
  desktop,
  async ({ page, registeredApp: app }) => {
    const state = await openSetup(page, app, true);
    await expect(page.getByText("Running", { exact: true })).toBeVisible();
    await expect(page.getByText("iPhone Safari")).toBeVisible();
    await button(page, "Update").click();
    await button(
      page.getByRole("dialog", { name: "Update the WebUI?" }),
      "Update",
    ).click();
    await expect(page.getByText("Version 0.1.200")).toBeVisible();
    await button(page, "Stop").click();
    await expect(button(page, "Invite a new browser")).toBeDisabled();
    await button(page, "Start").click();
    await expect(button(page, "Invite a new browser")).toBeEnabled();
    state.verification = "funnel_blocked";
    await button(page, "Check again").click();
    await expect(page.getByRole("alert")).toContainText("Funnel");
    await expect(button(page, "Invite a new browser")).toBeDisabled();
    await button(page, "Restart").click();
    await button(page, "Check again").click();
    await expect(page.getByText("Connected to this WebUI.")).toBeVisible();
    await button(page, "Revoke registration").click();
    await button(
      page.getByRole("dialog", { name: /Revoke the registration/ }),
      "Revoke registration",
    ).click();
    await expect(page.getByText("iPhone Safari")).toHaveCount(0);
    await button(page, "More actions").click();
    await page.getByRole("menuitem", { name: "Uninstall…" }).click();
    const dialog = page.getByRole("dialog", { name: "Uninstall the WebUI?" });
    await expect(button(dialog, "Cancel")).toBeFocused();
    await expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await button(dialog, "Uninstall").click();
    await expect(page.getByText(removeCommand)).toBeVisible();
    await expect(button(page, "Copy command")).toBeVisible();
  },
);
