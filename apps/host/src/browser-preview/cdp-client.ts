import { spawn, execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import { basename } from "node:path";
import type { Readable, Writable } from "node:stream";

export type BrowserLaunch = {
  browserPath: string;
  profile: string;
  proxyPort?: number;
  deviceScaleFactor?: number;
  allowNoSandbox: boolean;
  fontConfig?: string;
};
type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

export class CdpClient {
  readonly events = new EventEmitter();
  readonly #pending = new Map<number, Pending>();
  readonly #input: Writable;
  readonly #process;
  readonly exited: Promise<void>;
  #closed = false;
  #closing?: Promise<void>;
  #id = 0;
  stderr = "";
  constructor(options: BrowserLaunch) {
    const { browserPath, profile, allowNoSandbox, proxyPort, fontConfig } =
      options;
    const args = [
      "--remote-debugging-pipe",
      "--user-data-dir=" + profile,
      "--proxy-server=http://127.0.0.1:" + (proxyPort ?? 0),
      "--proxy-bypass-list=<-loopback>",
      "--disable-quic",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--disable-default-apps",
      "--disable-component-extensions-with-background-pages",
      "--disable-features=OptimizationHints,MediaRouter,NetworkTimeServiceQuerying,AimEnabled,AutofillServerCommunication",
      "--no-first-run",
      "--no-default-browser-check",
      "--use-mock-keychain",
      "--disable-extensions",
    ];
    // Screencast maximum dimensions alone cannot increase compositor resolution.
    if (options.deviceScaleFactor !== undefined)
      args.push(
        "--force-device-scale-factor=" +
          Math.min(2, Math.max(1, options.deviceScaleFactor)),
      );
    if (!basename(browserPath).startsWith("chrome-headless-shell"))
      args.push("--headless=new");
    // Isolate the preview from desktop keyrings even when a full browser is selected.
    if (process.platform === "linux") args.push("--password-store=basic");
    if (process.platform === "linux" && allowNoSandbox)
      args.push("--no-sandbox");
    const env: NodeJS.ProcessEnv = {};
    for (const key of Object.keys(process.env))
      if (!key.startsWith("IORI_")) env[key] = process.env[key];
    if (fontConfig) env.FONTCONFIG_FILE = fontConfig;
    const child = (this.#process = spawn(
      browserPath,
      [...args, "about:blank"],
      {
        env,
        stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
        windowsHide: true,
        detached: process.platform !== "win32",
      },
    ));
    child.stdout?.resume();
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      if (proxyPort === undefined) this.stderr += chunk;
    });
    this.#input = child.stdio[3] as Writable;
    const output = child.stdio[4] as Readable;
    const fail = (error: Error) => {
      if (this.#closed) return;
      this.#closed = true;
      for (const pending of this.#pending.values()) pending.reject(error);
      this.#pending.clear();
    };
    this.exited = new Promise((resolve) => {
      child.on("error", fail);
      child.once("close", () => {
        fail(new Error("Browser exited"));
        resolve();
        this.events.emit("exit");
      });
    });
    this.#input.on("error", fail);
    output.on("error", fail);
    output.on("end", () => fail(new Error("CDP disconnected")));
    let pending = "";
    output.setEncoding("utf8").on("data", (chunk: string) => {
      const parts = (pending + chunk).split("\0");
      pending = parts.pop()!;
      for (const part of parts) {
        let message;
        try {
          message = JSON.parse(part);
        } catch {
          fail(new Error("Invalid CDP frame"));
          this.#kill();
          return;
        }
        if (message.id) {
          const request = this.#pending.get(message.id);
          this.#pending.delete(message.id);
          if (message.error) request?.reject(new Error(message.error.message));
          else request?.resolve(message.result);
        } else if (message.method)
          this.events.emit(message.method, message.params, message.sessionId);
      }
    });
  }
  send<T = unknown>(
    method: string,
    params: object = {},
    sessionId?: string,
  ): Promise<T> {
    if (this.#closed) return Promise.reject(new Error("CDP disconnected"));
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, {
        resolve: (result) => resolve(result as T),
        reject,
      });
      this.#input.write(
        JSON.stringify({ id, method, params, sessionId }) + "\0",
      );
    });
  }
  #kill(signal: NodeJS.Signals = "SIGKILL") {
    const child = this.#process;
    if (!child.pid || child.exitCode !== null || child.signalCode !== null)
      return;
    if (process.platform === "win32")
      execFile(
        "taskkill.exe",
        ["/PID", String(child.pid), "/T", "/F"],
        { windowsHide: true },
        () => child.kill(),
      );
    else
      try {
        process.kill(-child.pid, signal);
      } catch {
        child.kill(signal);
      }
  }
  close(force = false) {
    if (force) this.#kill("SIGTERM");
    return (this.#closing ??= (async () => {
      if (!force) void this.send("Browser.close").catch(() => this.#kill());
      // Never depend on a renderer responding to Browser.close to release the profile.
      const timer = setTimeout(() => this.#kill(), 1000).unref();
      await this.exited;
      clearTimeout(timer);
    })());
  }
}
