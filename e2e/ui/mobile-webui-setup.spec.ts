import type { Locator, Page } from "@playwright/test";
import { test, expect, registerWebBrowser, type App } from "./fixtures/test.ts";

const desktop = { tag: ["@desktop", "@web-only"] };
const publicUrl = "https://workstation.example.ts.net:8443";
const localPort = 8792;
const allInterfacesPort = 8793;
const target = `http://127.0.0.1:${localPort}`;
const forwardingGuide =
  "Forward to this address. Keep the Host header, enable WebSockets for /ws and limit access to a trusted LAN or VPN.";
const serveCommand = `tailscale serve --bg --https=8443 ${localPort}`;
const removeCommand = "tailscale serve --https=8443 --set-path=/ off";
const button = (root: Page | Locator, name: string) =>
  root.getByRole("button", { name, exact: true });

const destination = "dev@builder";
const remoteUrl = "https://builder.example.ts.net:8443";
const lingerCommand = "sudo loginctl enable-linger dev";
const remoteName = "Remote Linux server (SSH)";

async function openSetup(
  page: Page,
  app: App,
  installed = false,
  remote?: "saved" | "new" | "arm64",
) {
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
    connections: [] as string[],
    actions: [] as string[],
    removed: [] as string[],
    remoteInstalled: remote === "saved",
    foreground: true,
    installed,
    running: installed,
    updated: false,
    added: false,
    failAdd: false,
    funnel: false,
    matched: installed,
    shared: false,
    statusReadError: false,
    controlError: false,
    sameName: false,
    verification: "ok",
    url: publicUrl,
    port: localPort,
    ipv4Addresses: [] as string[],
    listenScope: "loopback",
    invitations: 0,
    registered: installed,
    cancelled: false,
    expired: false,
  };
  const server = {
    kind: "ssh",
    id: "builder",
    sshDestination: destination,
    publicUrl: remoteUrl,
    lastCheckedAt: Date.UTC(2026, 5, 1),
  };
  function remoteStatus() {
    return {
      supported: true,
      installed: true,
      running: true,
      clientVersion: "0.1.200",
      updateAvailable: false,
      publicUrl: remoteUrl,
      listen: `127.0.0.1:${localPort}`,
      manualInstallDetected: false,
      hosts: [],
      localHost: { publicKey: app.hostKey, hostName: app.hostName },
    };
  }
  function remoteServe() {
    return {
      installed: true,
      loggedIn: true,
      suggestedLocalPort: localPort,
      recommendedCommand: serveCommand,
      existingRules: [],
      otherHttpsServicesOnHost: false,
      funnelOnTarget: state.funnel,
      foregroundOnlyOnTarget: state.foreground,
      matchedRule: {
        publicUrl: remoteUrl,
        httpsPort: 8443,
        target,
        funnel: state.funnel,
        persistence: state.foreground ? "foreground" : "background",
      },
    };
  }
  function invitation(url: string) {
    const code = `abcDEFghij0123456789abcdef0123456789abCde_${++state.invitations}`;
    return {
      id: code,
      code,
      inviteUrl: `${url}/#invite=${code}`,
      expiresAt: Date.now() + 600000,
    };
  }
  function reply(command: string, args: Record<string, unknown>) {
    switch (command) {
      case "targets_list":
        return [
          ...(state.installed ? [{ id: "local", kind: "local" }] : []),
          ...(state.remoteInstalled ? [server] : []),
        ];
      case "ssh_connect":
        state.connections.push(String(args.destination));
        return {
          ...args,
          os: "linux",
          arch: remote === "arm64" ? "arm64" : "x64",
          user: "dev",
          ipv4Addresses: ["192.0.2.42"],
          systemdAvailable: true,
          linger: remote === "new" ? "disabled" : "enabled",
          lingerCommand,
          installed: state.remoteInstalled,
          running: state.remoteInstalled,
          manualInstallDetected: false,
          status: state.remoteInstalled ? remoteStatus() : undefined,
          tailscale: remoteServe(),
        };
      case "ssh_disconnect":
        return;
      case "verify_public_url":
        return args.publicUrl === remoteUrl ? "ok" : "different_service";
      case "ssh_tailscale_status":
        return remoteServe();
      case "ssh_install":
        expect(args.options).toEqual({
          publicUrl: remoteUrl,
          localPort,
          accessMode: "tailscale",
          listenScope: "loopback",
        });
        state.remoteInstalled = true;
        return {
          target: server,
          status: remoteStatus(),
          linger: "disabled",
          lingerCommand,
        };
      case "ssh_action":
        state.actions.push(String(args.action));
        if (args.action === "status") return remoteStatus();
        if (args.action === "browsers_list") return { browsers: [browser] };
        if (args.action === "invite_create") return invitation(remoteUrl);
        if (args.action === "invite_status") return { status: "pending" };
        throw new Error(String(args.action));
      case "target_remove":
        state.removed.push(String(args.targetId));
        return;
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
          listen: state.installed
            ? `${state.listenScope === "any" ? "0.0.0.0" : "127.0.0.1"}:${state.port}`
            : undefined,
          manualInstallDetected: true,
          localHost: host,
          hosts: state.added ? [host] : [],
        };
      case "tailscale_status":
        return {
          ipv4Addresses: state.ipv4Addresses,
          installed: true,
          loggedIn: !state.statusReadError,
          statusReadError: state.statusReadError,
          dnsName: new URL(publicUrl).hostname,
          suggestedLocalPort: state.installed
            ? state.port
            : args.listenScope === "any"
              ? allInterfacesPort
              : localPort,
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
        state.listenScope = String(args.listenScope);
        state.port = Number(args.localPort);
        state.installed = state.running =
          state.port ===
          (state.listenScope === "any" ? allInterfacesPort : localPort);
        break;
      case "change_url":
        state.url = String(args.publicUrl);
        state.listenScope = String(args.listenScope);
        break;
      case "add_local_host":
        state.added = state.running;
        return { host, alreadyRegistered: false };
      case "verify_url":
        return state.verification;
      case "invite_create":
        return invitation(state.url);
      case "invite_status":
        if (state.expired) return { status: "expired" };
        return state.registered && state.invitations === 1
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
    let initial: number;
    socket.onMessage((message) => {
      const { id, command, args } = JSON.parse(String(message)) as {
        id: number;
        command: string;
        args: Record<string, unknown>;
      };
      if (command === "native_initial_state") initial = id;
      if (command === "native_ssh_candidates") {
        socket.send(JSON.stringify({ id, result: [destination] }));
      } else if (remote === "saved" && command === "native_web_setup_status") {
        socket.send(JSON.stringify({ id, error: "unavailable" }));
      } else if (
        command === "native_web_setup_add_local_host" &&
        state.failAdd
      ) {
        socket.send(JSON.stringify({ id, error: "add_failed" }));
      } else if (command.startsWith("native_web_setup_")) {
        socket.send(
          JSON.stringify({
            id,
            result: reply(command.slice("native_web_setup_".length), args),
          }),
        );
      } else bridge.send(message);
    });
    bridge.onMessage((message) => {
      if (remote === "new") {
        const response = JSON.parse(String(message)) as {
          id?: number;
          result?: { hosts: { sshDestination?: string }[] };
        };
        if (response.id === initial && response.result) {
          response.result.hosts[0].sshDestination = destination;
          socket.send(JSON.stringify(response));
          return;
        }
      }
      socket.send(message);
    });
  });
  await app.open(page);
  await button(page, "Settings").click();
  await page
    .getByRole("tab", { name: "Mobile and WebUI", exact: true })
    .click();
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
      ["Manual installation", "#1-set-up-https-with-tailscale-serve"],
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
    await button(page, "This PC").click();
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
  },
);

test(
  "URL入力前に信頼を確認し、別のマシンからの転送を設定して同じURLで待機範囲を変更する",
  desktop,
  async ({ page, app }) => {
    const state = await openSetup(page, app);
    state.ipv4Addresses = ["192.0.2.12", "198.51.100.7", "192.0.2.12"];
    await button(page, "This PC").click();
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
    expect(state.listenScope).toBe("any");
    await page.keyboard.press("Escape");
    const details = page.getByText(
      `All IPv4 addresses (port ${allInterfacesPort})`,
    );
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

test.describe("WebUI", () => {
  test.use({ selfHostedWeb: true });

  test(
    "WebUIの設定にブラウザを表示し、PC用のセットアップを表示しない",
    desktop,
    async ({ page, app }) => {
      await registerWebBrowser(page, app.url, "Desk");
      await button(page, "Settings").click();
      await expect(
        page.getByRole("tab", { name: "Browsers", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("tab", { name: "Mobile and WebUI", exact: true }),
      ).toHaveCount(0);
    },
  );
});

test(
  "Serveの転送先を再確認し、Funnelを拒否して別ポートではCookie共有の確認を求める",
  desktop,
  async ({ page, app, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const state = await openSetup(page, app);
    await button(page, "This PC").click();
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
  async ({ page, app }) => {
    const state = await openSetup(page, app);
    state.statusReadError = true;
    await button(page, "This PC").click();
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
        const copy = Array.from(document.querySelectorAll("button")).find(
          (button) => button.textContent === "Copy link",
        );
        if (!copy) return;
        observer.disconnect();
        copy.dataset.initialTop = String(copy.getBoundingClientRect().top);
      });
      observer.observe(document, { subtree: true, childList: true });
    });
    const state = await openSetup(page, app);
    state.failAdd = true;
    await button(page, "This PC").click();
    await expect(page.getByText(serveCommand)).toBeVisible();
    state.matched = true;
    await button(page, "Check again").click();
    const add = page.getByRole("checkbox", {
      name: /Add this .* Host “Workstation” to the WebUI \(optional\)/,
    });
    await expect(add).not.toBeChecked();
    await add.check();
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
    await expect(button(page, "Open Devices")).toBeEnabled();
  },
);

test(
  "招待を閉じた後に登録が完了したら、開き直した結果画面から次のブラウザを招待できる",
  desktop,
  async ({ page, app }) => {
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
  async ({ page, app }) => {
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
  async ({ page, app }) => {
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
    expect(state.invitations).toBe(0);
    await issue.click();
    await expect(
      button(dialog, "Enlarge browser invitation QR code"),
    ).toBeVisible();
    expect(state.invitations).toBe(1);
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

test(
  "このPCの状態取得に失敗しても登録済みのURLを確認・コピーでき、サーバー操作で初めてSSH接続する",
  desktop,
  async ({ page, app, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const state = await openSetup(page, app, false, "saved");
    await expect(page.getByText(remoteUrl, { exact: true })).toBeVisible();
    await expect(page.getByText(/Last checked/)).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Mobile and WebUI" }),
    ).toHaveCount(0);
    expect(state.connections).toEqual([]);
    await button(page, "Copy URL").click();
    await expect(button(page, "Copied")).toBeVisible();
    await button(page, "More actions").click();
    await page
      .getByRole("menuitem", { name: "Change SSH destination…" })
      .click();
    const input = page.getByRole("textbox", {
      name: "SSH destination",
      exact: true,
    });
    await input.fill("");
    await input.press("Control+v");
    await expect(input).toHaveValue(remoteUrl);
    await page.keyboard.press("Escape");
    await button(page, "Check again").click();
    await expect(page.getByText("Connected to this WebUI.")).toBeVisible();
    expect(state.connections).toEqual([]);
    await button(page, "Check registered browsers").click();
    await expect(page.getByText("iPhone Safari")).toBeVisible();
    expect(state.connections).toEqual([destination]);
    expect(state.actions).toContain("status");
  },
);

test(
  "SSHでLinux ARM64を検出するとDocker Composeの手順を案内する",
  desktop,
  async ({ page, app, context }) => {
    await openSetup(page, app, false, "arm64");
    await button(page, remoteName).click();
    await button(page, destination).click();
    const dialog = page.getByRole("dialog", { name: remoteName });
    await expect(dialog).toContainText(
      "WebUI setup over SSH requires Linux x64.",
    );
    await expect(button(dialog, "Install and invite")).toHaveCount(0);
    await context.route("**/guides/self-hosted-webui.md*", (route) =>
      route.fulfill({ body: "" }),
    );
    const opened = context.waitForEvent("page");
    await button(dialog, "Docker Compose").click();
    const guide = await opened;
    await expect(guide).toHaveURL(
      /guides\/self-hosted-webui\.md#docker-compose$/,
    );
    await guide.close();
  },
);

test(
  "SSH導入でlingerの警告を確認し、一時転送とFunnelを拒否して常時転送で招待後に一覧だけから削除する",
  desktop,
  async ({ page, registeredApp: app, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const state = await openSetup(page, app, true, "new");
    await button(page, "More actions").click();
    await page
      .getByRole("menuitem", { name: "Add a WebUI in another location…" })
      .click();
    await button(page, remoteName).click();
    await page.getByRole("button", { name: /dev@builder/ }).click();
    const setup = page.getByRole("dialog", { name: "Set up WebUI" });
    const linger = setup
      .getByRole("alert")
      .filter({ hasText: "The WebUI will stop when you sign out." });
    await expect(linger).toContainText(
      "Run this command on the server to keep it running after you sign out. You can also set this up later.",
    );
    await expect(linger).toContainText(lingerCommand);
    await button(linger, "Copy command").click();
    await expect(button(linger, "Copied")).toBeVisible();
    await setup.getByRole("tab", { name: "My HTTPS URL" }).click();
    const url = setup.getByRole("textbox", { name: "HTTPS URL" });
    await url.press("Control+v");
    await expect(url).toHaveValue(lingerCommand);
    await setup.getByRole("radio", { name: "Another machine" }).check();
    const remoteTarget = `http://192.0.2.42:${localPort}`;
    await expect(setup.getByText(remoteTarget)).toBeVisible();
    await button(setup, "Copy URL").click();
    await expect(button(setup.getByRole("tabpanel"), "Copied")).toBeVisible();
    await url.fill("");
    await url.press("Control+v");
    await expect(url).toHaveValue(remoteTarget);
    await url.fill("https://builder.example");
    await button(setup, "Install and invite").click();
    const trust = setup.getByRole("checkbox", {
      name: /I use a dedicated hostname/,
    });
    const required = setup.getByText(
      "Check the confirmation above to continue.",
    );
    await expect(trust).toBeFocused();
    await expect(required).toBeInViewport();
    await trust.check();
    await expect(required).toBeHidden();
    await setup.getByRole("tab", { name: "Tailscale Serve" }).click();
    const serve = setup.getByRole("tabpanel");
    await expect(serve).toContainText(
      "This forwarding will stop when you close the terminal.",
    );
    await expect(serve).toContainText(serveCommand);
    const install = button(setup, "Install and invite");
    await expect(install).toBeDisabled();
    state.foreground = false;
    state.funnel = true;
    await button(serve, "Check again").click();
    await expect(serve.getByRole("alert")).toContainText("Funnel");
    await expect(install).toBeDisabled();
    state.funnel = false;
    await button(serve, "Check again").click();
    await expect(install).toBeEnabled();
    const add = setup.getByRole("checkbox", { name: /Add this server’s Host/ });
    await expect(add).toBeVisible();
    await expect(add).not.toBeChecked();
    await install.click();
    const invite = page.getByRole("dialog", { name: "Register a browser" });
    await expect(
      button(invite, "Enlarge browser invitation QR code"),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    const nav = page.getByRole("navigation", { name: "Mobile and WebUI" });
    await expect(button(nav, destination)).toHaveAttribute(
      "aria-current",
      "page",
    );
    await button(nav, "This PC").click();
    await expect(page.getByText(publicUrl, { exact: true })).toBeVisible();
    await button(nav, destination).click();
    await expect(page.getByText(remoteUrl, { exact: true })).toBeVisible();
    await button(page, "More actions").click();
    await page.getByRole("menuitem", { name: "Remove from list…" }).click();
    const remove = page.getByRole("dialog", { name: "Remove from list" });
    await expect(remove).toContainText("It won’t stop or uninstall the WebUI.");
    await button(remove, "Remove from list").click();
    await expect(nav).toHaveCount(0);
    await expect(page.getByText(publicUrl, { exact: true })).toBeVisible();
    expect(state.removed).toEqual(["builder"]);
    expect(state.connections).toEqual([destination]);
    expect(state.actions).not.toContain("stop");
    expect(state.actions).not.toContain("uninstall");
    expect(state.actions).not.toContain("add_local_host");
  },
);
