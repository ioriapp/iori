import {
  test as base,
  expect,
  type Page,
  type Locator,
  type BrowserContext,
} from "@playwright/test";
import { execFileSync, fork, spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import type {
  PushNotificationSettings,
  RequestMethod,
  RequestParamsByMethod,
  ResultByMethod,
} from "../../../packages/protocol/src/index.ts";
import {
  prepareRealClientPage,
  startRealClient,
  waitForClientReady,
} from "../../../verification/client/session.mjs";

export type ClientPlatform = "web" | "windows" | "android";
export type TestOptions = {
  clientUpdates: boolean;
  selfHostedWeb: boolean;
  clientPlatform: ClientPlatform;
  hostEnvironment: Record<string, string> | undefined;
};

type Started = {
  id: number;
  deviceId: number;
  url: string;
  folder: string;
  cliId: string;
  hostMs: number;
  hostKey: string;
  hostName: string;
  inviteText: string;
  updateVersion?: string;
  clientReleaseVersion?: string;
};
type RequestHost = <M extends RequestMethod>(
  method: M,
  params: RequestParamsByMethod[M],
) => Promise<ResultByMethod[M]>;
export type HostFixture = Omit<Started, "deviceId" | "url"> & {
  request: RequestHost;
  stop(options?: { stopDaemon?: boolean }): Promise<void>;
  start(): Promise<void>;
  restart(options?: { stopDaemon?: boolean }): Promise<void>;
  releaseAsset(): Promise<void>;
  forge(options?: {
    issueCount?: number;
    jobNames?: string[];
    log?: string;
    pr?: "detail" | "create";
  }): Promise<{
    origin: string;
    repository: string;
    worktree: string;
    token: string;
  }>;
};
export type App = Started & {
  open(page: Page): Promise<void>;
  back(page: Page): Promise<void>;
  background(page: Page): Promise<void>;
  resume(page: Page): Promise<void>;
  request: RequestHost;
  input(terminalId: string, data: string): Promise<void>;
  register(): Promise<void>;
  terminalText(terminalId: string, expected: string | RegExp): Promise<string>;
  waitForTerminalResize(
    terminal: Locator,
    terminalId: string,
    previousCols: number,
    direction: number,
  ): Promise<number>;
  faults: {
    fail(method: string): Promise<void>;
    dropResponse(method: RequestMethod): Promise<void>;
    hold(method: string, options?: { hostKey: string }): Promise<void>;
    holdNative(command: string): Promise<void>;
    clear(): Promise<void>;
  };
  host: HostFixture;
  addHost(options?: { updates?: boolean }): Promise<HostFixture>;
  registerHost(host: HostFixture): Promise<void>;
  addDevice(options?: {
    register?: boolean;
  }): Promise<{ app: App; page: Page; context: BrowserContext }>;
  pushSettings(): Promise<PushNotificationSettings[]>;
  setOffline(value: boolean): Promise<void>;
  files(files: Record<string, string>): Promise<void>;
  updates: {
    publish(): Promise<void>;
    failDownload(): Promise<void>;
    restart(page: Page, trigger: () => Promise<void>): Promise<Page>;
  };
};
type Fixtures = TestOptions & {
  app: App;
  registeredApp: App;
};

async function withWebServer(
  app: Started,
  parallelIndex: number,
  use: (url: string) => Promise<void>,
) {
  const binary = resolve(
    process.env.CARGO_TARGET_DIR ?? "apps/web/target",
    "debug",
    process.platform === "win32" ? "iori-web.exe" : "iori-web",
  );
  const data = ["--data-dir", join(app.folder, "..", "web")];
  const port = createServer();
  const basePort = Number(process.env.IORI_PORT);
  // Each parallel worker owns one of the worktree's ten ports.
  port.listen(
    basePort && parallelIndex < 10 ? basePort + parallelIndex : 0,
    "127.0.0.1",
  );
  await once(port, "listening");
  const address = port.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  const listen = `127.0.0.1:${address.port}`;
  const origin = `http://${listen}`;
  await port[Symbol.asyncDispose]();
  execFileSync(binary, [
    "config",
    "set",
    "--listen",
    listen,
    "--public-url",
    origin,
    ...data,
  ]);
  const server = spawn(binary, ["serve", ...data], { stdio: "inherit" });
  const closed = once(server, "exit");
  try {
    await expect
      .poll(async () => {
        const session = await fetch(origin + "/api/session").catch(
          () => undefined,
        );
        return session?.ok ? session.json() : undefined;
      })
      .toMatchObject({ authenticated: false });
    const [, url] = execFileSync(binary, ["invite", ...data], {
      encoding: "utf8",
    })
      .trim()
      .split(/\r?\n/);
    await use(url);
  } finally {
    server.kill("SIGINT");
    await closed;
  }
}

const queuedUiRegistration = new WeakSet<App>();
const realClients = new WeakMap<
  Page,
  Awaited<ReturnType<typeof startRealClient>>
>();

async function registerRealClientThroughUi(page: Page, descriptor: Started) {
  await page
    .getByRole("textbox", { name: "Invitation", exact: true })
    .fill(descriptor.inviteText);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator('[data-iori-value="host-name"]')).toHaveText(
    descriptor.hostName,
  );
  await page.getByRole("button", { name: "Register", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "Add folder",
      exact: true,
    }),
  ).toBeVisible();
}

export const test = base.extend<Fixtures>({
  clientUpdates: [false, { option: true }],
  selfHostedWeb: [false, { option: true }],
  clientPlatform: ["web", { option: true }],
  hostEnvironment: [undefined, { option: true }],
  page: [
    async ({ page, clientPlatform, clientUpdates }, use, info) => {
      if (clientPlatform === "web") {
        await use(page);
        return;
      }
      const launchStarted = performance.now();
      const client = await startRealClient(clientPlatform, {
        updates: clientUpdates,
      });
      realClients.set(client.page, client);
      info.annotations.push({
        type: "clientLaunchMs",
        description: String(performance.now() - launchStarted),
      });
      try {
        await use(client.page);
      } finally {
        realClients.delete(client.page);
        if (info.status !== info.expectedStatus) {
          const screenshot = await client.page
            .screenshot()
            .catch(() => undefined);
          if (screenshot) {
            await info.attach("real-client-failure", {
              body: screenshot,
              contentType: "image/png",
            });
          }
        }
        const closing = performance.now();
        await client.close();
        info.annotations.push({
          type: "clientCleanupMs",
          description: String(performance.now() - closing),
        });
      }
    },
    { scope: "test", timeout: 90_000 },
  ],
  app: async (
    { browser, clientUpdates, clientPlatform, hostEnvironment, selfHostedWeb },
    use,
    info,
  ) => {
    const child = fork(new URL("./runtime.mjs", import.meta.url), [], {
      execArgv: [],
      stdio: ["ignore", "inherit", "inherit", "ipc"],
      env: Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => name !== "CLAUDECODE" && !name.startsWith("CLAUDE_CODE_"),
        ),
      ),
    });
    let next = 0;
    const contexts = new Set<BrowserContext>();
    const pending = new Map<
      number,
      { resolve(value: unknown): void; reject(error: Error): void }
    >();
    child.on(
      "message",
      (message: { id: number; result?: unknown; error?: string }) => {
        const request = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) request?.reject(new Error(message.error));
        else request?.resolve(message.result);
      },
    );
    child.on("exit", (code) => {
      for (const request of pending.values())
        request.reject(new Error(`UI runtime exited (${code})`));
      pending.clear();
    });
    const call = <T>(method: string, params?: unknown): Promise<T> =>
      new Promise((resolve, reject) => {
        const id = ++next;
        pending.set(id, { resolve: (value) => resolve(value as T), reject });
        child.send({ id, method, params });
      });
    const makeHost = (descriptor: Started): HostFixture => ({
      ...descriptor,
      request: (method, params) =>
        call("request", { hostId: descriptor.id, method, params }),
      stop: (options) =>
        call("hostControl", {
          hostId: descriptor.id,
          action: "stop",
          ...options,
        }),
      start: () =>
        call("hostControl", { hostId: descriptor.id, action: "start" }),
      restart: (options) =>
        call("hostControl", {
          hostId: descriptor.id,
          action: "restart",
          ...options,
        }),
      releaseAsset: () =>
        call("updates", { hostId: descriptor.id, action: "releaseAsset" }),
      forge: (options) =>
        call("forge", { hostId: descriptor.id, ...(options ?? {}) }),
    });
    const observe = async (
      sample: () => Promise<{ satisfied: boolean; output: string }>,
    ) => {
      await expect.poll(sample).toMatchObject({ satisfied: true });
    };
    const realClient = clientPlatform !== "web";
    const unsupported = (name: string) => () => {
      throw new Error(
        `${name} is not supported on real ${clientPlatform} client`,
      );
    };
    const makeApp = (descriptor: Started): App => {
      const instance: App = {
        ...descriptor,
        open: async (targetPage) => {
          if (clientPlatform === "web") {
            await targetPage.goto(descriptor.url);
            return;
          }
          await prepareRealClientPage(targetPage, { language: "en" });
          if (clientPlatform === "windows") {
            await targetPage
              .getByRole("button", {
                name: "Connect with an invitation",
                exact: true,
              })
              .click();
          }
          if (queuedUiRegistration.has(instance)) {
            queuedUiRegistration.delete(instance);
            const registrationStarted = performance.now();
            await registerRealClientThroughUi(targetPage, descriptor);
            info.annotations.push({
              type: "registrationMs",
              description: String(performance.now() - registrationStarted),
            });
          }
        },
        back: async (targetPage) => {
          const client = realClients.get(targetPage);
          if (client?.back) {
            await client.back();
            return;
          }
          if (clientPlatform === "web" && info.project.use.isMobile) {
            await targetPage.goBack();
            return;
          }
          await targetPage.keyboard.press("Alt+ArrowLeft");
        },
        background: async (targetPage) => {
          const client = realClients.get(targetPage);
          if (client?.background) {
            await client.background();
            return;
          }
          throw new Error(
            `app.background is not supported on ${clientPlatform} client`,
          );
        },
        resume: async (targetPage) => {
          const client = realClients.get(targetPage);
          if (client?.resume) {
            await client.resume();
            return;
          }
          throw new Error(
            `app.resume is not supported on ${clientPlatform} client`,
          );
        },
        pushSettings: () => call("pushSettings", { hostId: descriptor.id }),
        host: makeHost(descriptor),
        request: (method, params) => call("request", { method, params }),
        register: realClient
          ? unsupported("app.register")
          : () => call("register", { deviceId: descriptor.deviceId }),
        input: (terminalId, data) => call("input", { terminalId, data }),
        terminalText: async (terminalId, expected) => {
          let text = "";
          const pattern =
            typeof expected === "string"
              ? new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
              : expected;
          await observe(async () => {
            text = await call<string>("terminalText", {
              deviceId: descriptor.deviceId,
              terminalId,
            });
            return { satisfied: pattern.test(text), output: text };
          });
          return text;
        },
        waitForTerminalResize: async (
          terminal,
          terminalId,
          previousCols,
          direction,
        ) => {
          let attempt = 0,
            cols = previousCols;
          await observe(async () => {
            const marker = `IORI_SIZE_${++attempt}:`;
            await sendLine(terminal, `printf '${marker}'; /usr/bin/stty size`);
            const output = await call<string>("terminalText", {
              deviceId: descriptor.deviceId,
              terminalId,
            });
            const match = [
              ...output.matchAll(/IORI_SIZE_\d+:(\d+) (\d+)\r?\n/g),
            ].at(-1);
            if (match) cols = Number(match[2]);
            return { satisfied: (cols - previousCols) * direction > 0, output };
          });
          return cols;
        },
        faults: realClient
          ? {
              fail: unsupported("app.faults.fail"),
              dropResponse: unsupported("app.faults.dropResponse"),
              hold: unsupported("app.faults.hold"),
              holdNative: unsupported("app.faults.holdNative"),
              clear: unsupported("app.faults.clear"),
            }
          : {
              fail: (method) =>
                call("fault", {
                  deviceId: descriptor.deviceId,
                  action: "fail",
                  args: [method],
                }),
              dropResponse: (method) =>
                call("fault", {
                  deviceId: descriptor.deviceId,
                  action: "dropResponse",
                  args: [method],
                }),
              hold: (...args) =>
                call("fault", {
                  deviceId: descriptor.deviceId,
                  action: "hold",
                  args,
                }),
              holdNative: (command) =>
                call("fault", {
                  deviceId: descriptor.deviceId,
                  action: "holdNative",
                  args: [command],
                }),
              clear: () =>
                call("fault", {
                  deviceId: descriptor.deviceId,
                  action: "clear",
                  args: [],
                }),
            },
        addHost: async (options) =>
          makeHost(await call<Started>("addHost", options)),
        registerHost: realClient
          ? unsupported("app.registerHost")
          : (host) =>
              call("register", {
                hostId: host.id,
                deviceId: descriptor.deviceId,
                fresh: true,
              }),
        addDevice: realClient
          ? unsupported("app.addDevice")
          : async ({ register = true } = {}) => {
              const device = await call<{ deviceId: number; url: string }>(
                "addDevice",
              );
              if (register)
                await call("register", {
                  deviceId: device.deviceId,
                  fresh: true,
                  name: "Second UI device",
                });
              const context = await browser.newContext({
                viewport: { width: 1440, height: 900 },
                locale: "en-US",
              });
              contexts.add(context);
              return {
                app: makeApp({ ...descriptor, ...device }),
                context,
                page: await context.newPage(),
              };
            },
        setOffline: realClient
          ? unsupported("app.setOffline")
          : (value) =>
              call("offline", { deviceId: descriptor.deviceId, value }),
        files: (files) => call("files", { files }),
        updates: realClient
          ? {
              publish:
                clientPlatform === "windows"
                  ? () => call("updates", { action: "publish" })
                  : unsupported("app.updates.publish"),
              failDownload: unsupported("app.updates.failDownload"),
              restart:
                clientPlatform === "windows"
                  ? async (targetPage, trigger) => {
                      const client = realClients.get(targetPage);
                      if (!client?.restartAfterUpdate) {
                        throw new Error(
                          "app.updates.restart requires clientUpdates on Windows client",
                        );
                      }
                      realClients.delete(targetPage);
                      const restartedPage =
                        await client.restartAfterUpdate(trigger);
                      realClients.set(restartedPage, client);
                      await waitForClientReady(restartedPage);
                      return restartedPage;
                    }
                  : unsupported("app.updates.restart"),
            }
          : {
              publish: () => call("updates", { action: "publish" }),
              failDownload: () => call("updates", { action: "failDownload" }),
              restart: unsupported("app.updates.restart"),
            },
      };
      return instance;
    };
    const started = performance.now();
    let bodyStarted: number | undefined;
    try {
      const app = await call<Started>("start", {
        updates: clientUpdates,
        realClient: realClient || selfHostedWeb,
        environment: hostEnvironment,
      });
      info.annotations.push(
        { type: "hostMs", description: String(app.hostMs) },
        { type: "setupMs", description: String(performance.now() - started) },
      );
      bodyStarted = performance.now();
      if (selfHostedWeb)
        await withWebServer(app, info.parallelIndex, (url) =>
          use(makeApp({ ...app, url })),
        );
      else await use(makeApp(app));
    } finally {
      if (bodyStarted !== undefined) {
        const registrationMs = Number(
          info.annotations.find((a) => a.type === "registrationMs")
            ?.description ?? 0,
        );
        info.annotations.push({
          type: "bodyMs",
          description: String(performance.now() - bodyStarted - registrationMs),
        });
      }
      const closing = performance.now();
      for (const context of contexts) await context.close();
      await call("close");
      info.annotations.push({
        type: "cleanupMs",
        description: String(performance.now() - closing),
      });
    }
  },
  registeredApp: async ({ app, clientPlatform }, use, info) => {
    if (clientPlatform === "web") {
      const started = performance.now();
      await app.register();
      info.annotations.push({
        type: "registrationMs",
        description: String(performance.now() - started),
      });
    } else {
      queuedUiRegistration.add(app);
    }
    await use(app);
  },
});
export { expect };

export const browserRegistration = (page: Page) =>
  page.getByRole("heading", { name: "Register this browser" });

export async function registerWebBrowser(
  page: Page,
  url: string,
  name: string,
) {
  await page.goto(url);
  await expect(browserRegistration(page)).toBeVisible();
  await expect(page).toHaveURL(url);
  await expect(page.getByLabel("Invitation", { exact: true })).toHaveCount(0);
  await page.getByLabel("Device name").fill(name);
  await page.getByRole("button", { name: "Register", exact: true }).click();
  await expect(browserRegistration(page)).toBeHidden();
  await expect(page).toHaveURL(new URL("/", url).href);
}

export async function registerWebHost(page: Page, app: App) {
  await registerWebBrowser(page, app.url, "Desk");
  await page
    .getByRole("textbox", { name: "Host invitation code", exact: true })
    .fill(app.inviteText);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator('[data-iori-value="host-name"]')).toHaveText(
    app.hostName,
  );
  await expect(
    page.getByText(
      /Name for this iori-web.*Shared across all registered browsers/,
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Register", exact: true }).click();
}

export async function useLoopbackHost(app: App) {
  await app.host.stop();
  await writeFile(
    join(app.folder, "..", "iori-host", "network.json"),
    JSON.stringify({ scope: "loopback" }),
  );
  await app.host.start();
  await app.registerHost(app.host);
  expect((await app.request("host.info", {})).connectionScope).toBe("loopback");
}

export async function openFolder(page: Page, app: App, mobile = false) {
  if (mobile)
    await expect(page.locator('[data-iori-view="mobile-list"]')).toBeVisible();
  await page.getByRole("button", { name: "Add folder", exact: true }).click();
  const picker = page.locator('[data-iori-view="folder-picker"]');
  await picker.getByRole("tab", { name: "Browse", exact: true }).click();
  const input = picker.getByRole("combobox", {
    name: "Folder path",
    exact: true,
  });
  await expect(input).toHaveValue(/.+/);
  await input.fill(app.folder);
  await picker.locator('[data-iori-action="folder-open"]').click();
  await expect(
    page.locator("[data-iori-current-worktree-path]"),
  ).toHaveAttribute("data-iori-current-worktree-path", app.folder);
}
export function visibleTerminal(page: Page) {
  return page.locator(
    '[data-iori-view="terminal"][data-iori-displayed="true"]',
  );
}
export async function terminalId(terminal: Locator) {
  await expect(terminal).toHaveAttribute("data-iori-terminal-id", /.+/);
  return (await terminal.getAttribute("data-iori-terminal-id"))!;
}
export async function sendLine(terminal: Locator, line: string) {
  // xterm's accessible input is supplied by xterm itself.
  const input = terminal.getByRole("textbox");
  await input.pressSequentially(line);
  await input.press("Enter");
}

export async function waitForCliUsage(app: App, cliIds: string[]) {
  await expect
    .poll(async () => {
      const { clis } = await app.request("cli.list", {});
      return cliIds.every(
        (id) =>
          (clis.find((cli) => cli.id === id)?.usage?.windows.length ?? 0) > 0,
      );
    })
    .toBe(true);
}

export async function waitForCliUsageMappings(
  app: App,
  cliId: string,
  expected: unknown,
) {
  await expect
    .poll(async () => {
      const { clis } = await app.request("cli.list", {});
      return clis.find((cli) => cli.id === cliId)?.usageMappings ?? [];
    })
    .toEqual(expected);
}
