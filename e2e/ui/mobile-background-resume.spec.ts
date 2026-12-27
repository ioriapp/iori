import type { Page } from "@playwright/test";
import { launch, openPath } from "./fixtures/journeys.ts";
import {
  type App,
  test,
  expect,
  openFolder,
  registerWebHost,
  visibleTerminal,
  terminalId,
  sendLine,
} from "./fixtures/test.ts";

// Exercise the same browser events as an already open PWA. The Host and
// Terminal are real. Only the OS changing visibility and delivering a push
// are simulated.
async function mobileConversation(page: Page, app: App, selfHosted = false) {
  await page.addInitScript(() => {
    let visible = true;
    Object.defineProperty(document, "visibilityState", {
      get: () => (visible ? "visible" : "hidden"),
    });
    function show(next: boolean) {
      visible = next;
      document.dispatchEvent(new Event("visibilitychange"));
    }
    let target: { hostKey?: string; terminalId?: string };
    const notify = (type: string) => {
      const data = { type, id: "resume" };
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent("message", {
          data:
            type === "iori:notification-cancel" ? data : { ...data, target },
        }),
      );
    };
    document.addEventListener("test-background", () => show(false));
    document.addEventListener("test-prepare", (event) => {
      const { ioriHostKey, ioriTerminalId } = (event.target as HTMLElement)
        .dataset;
      target = { hostKey: ioriHostKey, terminalId: ioriTerminalId };
      notify("iori:notification-prepare");
    });
    document.addEventListener("test-focus", () => {
      show(true);
      window.dispatchEvent(new Event("focus"));
    });
    document.addEventListener("test-early-focus", () => {
      window.dispatchEvent(new Event("focus"));
      show(true);
    });
    document.addEventListener("test-deliver", () =>
      notify("iori:notification-click"),
    );
    document.addEventListener("test-cancel", () =>
      notify("iori:notification-cancel"),
    );
  });
  if (selfHosted) await registerWebHost(page, app);
  else await app.open(page);
  await openFolder(page, app, true);
  await launch(page, app.cliId);
  const conversation = visibleTerminal(page);
  const id = await terminalId(conversation);
  await app.terminalText(id, "ACTOR_READY");
  const workspace = page.locator('[data-iori-view="workspace"]');
  const prepare = () =>
    page.locator('[data-iori-view="terminal"]').dispatchEvent("test-prepare");
  return {
    id,
    loading: page.getByRole("status").filter({ hasText: "Loading" }),
    async background() {
      await workspace.dispatchEvent("test-background");
      await expect(workspace).not.toHaveAttribute(
        "data-iori-state",
        "connected",
      );
    },
    prepare,
    async focus() {
      await workspace.dispatchEvent("test-focus");
      await expect(workspace).toHaveAttribute("data-iori-state", "connected");
    },
    async resumeNotification(focusFirst: boolean) {
      if (!focusFirst) await prepare();
      await workspace.dispatchEvent(
        focusFirst ? "test-early-focus" : "test-focus",
      );
      if (focusFirst) await prepare();
      await workspace.dispatchEvent("test-deliver");
    },
    deliver: () => workspace.dispatchEvent("test-deliver"),
    cancel: () => workspace.dispatchEvent("test-cancel"),
  };
}

async function blockSocketAtDisconnect(page: Page, reply: boolean) {
  let onBlocked!: () => void;
  const blocked = new Promise<void>((resolve) => {
    onBlocked = resolve;
  });
  let offline = false;
  await page.routeWebSocket("**/ws", (socket) => {
    const server = socket.connectToServer();
    if (offline) return;
    // Keep the old socket OPEN, dropping traffic in both directions.
    let disconnect: number | undefined;
    socket.onMessage((data) => {
      if (offline) return;
      const { command, id } = JSON.parse(String(data));
      if (command === "native_disconnect") disconnect = id;
      server.send(data);
    });
    server.onMessage((data) => {
      if (offline) return;
      if (
        disconnect !== undefined &&
        JSON.parse(String(data)).id === disconnect
      ) {
        offline = true;
        if (reply) socket.send(data);
        onBlocked();
        return;
      }
      socket.send(data);
    });
  });
  return { blocked };
}

test.describe("セルフホスト WebUI の通知からの復帰", () => {
  test.use({ selfHostedWeb: true });
  if (process.env.IORI_PORT) test.describe.configure({ mode: "default" });

  for (const reply of [false, true]) {
    test(
      `背面で Host の切断応答が${reply ? "届いた後に" : "届く前に"}通信が途絶えても、通知先の会話をすぐに開く`,
      { tag: ["@phone", "@web-only", "@webkit-smoke"] },
      async ({ page, app, selfHostedWeb }) => {
        const { blocked } = await blockSocketAtDisconnect(page, reply);
        const mobile = await mobileConversation(page, app, selfHostedWeb);
        await page.getByRole("button", { name: "Files", exact: true }).tap();
        const files = page.getByRole("tree", { name: "Files" });
        await expect(files).toBeVisible();
        await mobile.background();
        await blocked;
        await mobile.resumeNotification(reply);
        await expect(
          visibleTerminal(page).and(
            page.locator('[data-iori-stream-state="ready"]'),
          ),
        ).toHaveAttribute("data-iori-terminal-id", mobile.id, {
          timeout: 2500,
        });
        await expect(mobile.loading).toBeHidden();
        await expect(files).toBeHidden();
      },
    );
  }
});

async function prepareFromFiles(page: Page, app: App) {
  await app.files({ "notes.txt": "Meeting notes" });
  const mobile = await mobileConversation(page, app);
  await page.getByRole("button", { name: "Files", exact: true }).tap();
  const files = page.getByRole("tree", { name: "Files" });
  await expect(files).toBeVisible();
  await mobile.background();
  await mobile.prepare();
  // The old screen must already be covered before the worker focuses the tab.
  await expect(mobile.loading).toBeVisible();
  await expect(files).toBeHidden();
  return { mobile, files };
}

test(
  "通知先を開く準備がキャンセルされると Files に戻ってファイルを開ける",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const { mobile, files } = await prepareFromFiles(page, app);
    await mobile.cancel();
    await expect(mobile.loading).toBeHidden();
    await expect(files).toBeVisible();
    await mobile.focus();
    await files.getByRole("treeitem", { name: "notes.txt" }).tap();
    await expect(
      page.getByText("Meeting notes", { exact: true }),
    ).toBeVisible();
  },
);

test(
  "Files から通知で復帰すると接続と対象の検索中は Files を隠し、通知先の会話を開く",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    const { mobile, files } = await prepareFromFiles(page, app);
    await app.faults.hold("terminal.list");
    await mobile.focus();
    await expect(mobile.loading).toBeVisible();
    await expect(files).toBeHidden();
    await mobile.deliver();
    await expect(mobile.loading).toBeVisible();
    await expect(files).toBeHidden();
    await app.faults.clear();
    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      mobile.id,
    );
    await expect(mobile.loading).toBeHidden();
    await expect(files).toBeHidden();
  },
);

test(
  "同じ会話を通知で開き直すときは PC 幅の画面を先に受け取らず、最初からスマホ幅で表示する",
  { tag: ["@phone", "@web-only"] },
  async ({ page, registeredApp: app }) => {
    let resuming = false;
    const snapshots: number[] = [];
    let lists = 0;
    page.on("websocket", (socket) => {
      socket.on("framesent", ({ payload }) => {
        if (!resuming || typeof payload !== "string") return;
        const { command, args } = JSON.parse(payload);
        if (
          command === "native_request" &&
          JSON.parse(args.json).method === "terminal.list"
        )
          lists++;
      });
      socket.on("framereceived", ({ payload }) => {
        if (!resuming || typeof payload !== "string") return;
        const message = JSON.parse(payload);
        if (message.event !== "native://terminal-frame") return;
        const frame = JSON.parse(message.payload.json);
        if (frame.kind === "terminal.snapshot")
          snapshots.push(frame.snapshot.cols);
      });
    });
    const mobile = await mobileConversation(page, app);
    const phone = visibleTerminal(page);
    const width = Number(await phone.getAttribute("data-iori-cols"));
    await mobile.background();

    const desktop = await app.addDevice();
    await desktop.app.open(desktop.page);
    await openPath(desktop.page, app.folder, app.hostKey);
    await desktop.page
      .locator(`[data-iori-terminal-row="${mobile.id}"]`)
      .click();
    const computer = visibleTerminal(desktop.page);
    await expect(computer).toHaveAttribute("data-iori-stream-state", "ready");
    expect(
      Number(await computer.getAttribute("data-iori-cols")),
    ).toBeGreaterThan(width);

    resuming = true;
    await app.faults.hold("terminal.list");
    await mobile.prepare();
    await mobile.focus();
    await mobile.deliver();
    await expect(mobile.loading).toBeVisible();
    await app.faults.clear();
    await expect(mobile.loading).toBeHidden();
    await expect(phone).toHaveAttribute("data-iori-stream-state", "ready");
    await expect(phone).toHaveAttribute("data-iori-cols", String(width));
    expect(snapshots).toEqual([width]);
    expect(lists).toBe(1);
  },
);

test(
  "スマホで背面から戻ってもTerminalへ入力できる",
  { tag: ["@phone", "@android-only"] },
  async ({ page, registeredApp: app }) => {
    await app.open(page);
    await openFolder(page, app, true);
    await page.getByRole("button", { name: "New tab", exact: true }).tap();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Bash", exact: true })
      .tap();
    const terminal = visibleTerminal(page);
    const id = await terminalId(terminal);
    await app.terminalText(id, /[$#] /);
    await sendLine(terminal, "printf 'BEFORE_BG:%s\\n' ok");
    await app.terminalText(id, /BEFORE_BG:ok\r?\n/);

    await app.background(page);
    await app.resume(page);

    await expect(visibleTerminal(page)).toHaveAttribute(
      "data-iori-terminal-id",
      id,
    );
    await sendLine(visibleTerminal(page), "printf 'AFTER_BG:%s\\n' ok");
    const output = await app.terminalText(id, /AFTER_BG:ok\r?\n/);
    expect(output.match(/AFTER_BG:ok/g)).toHaveLength(1);
  },
);
