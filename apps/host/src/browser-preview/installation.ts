import { join } from "node:path";
import { lstat, readdir, rm } from "node:fs/promises";
import type {
  BrowserPreviewStatus as Status,
  RequestParamsByMethod,
} from "@iori/protocol";
import type { HostStore } from "../store.ts";
import { errorCode, ReadingFailure } from "../reading-failure.ts";
import { detectBrowsers } from "./detect.ts";
import { platform, release, type Manifest } from "./manifest.ts";
import { installRuntime, type Fetcher } from "./installer.ts";
import { diagnose } from "./diagnostics.ts";

export interface BrowserPreviewManagerOptions {
  root: string;
  store: Pick<
    HostStore,
    "browserPreviewConfig" | "saveBrowserPreviewConfig" | "assignedPort"
  >;
  managementPorts: () => number[];
  publish: (status: Status) => void;
  shareableAgent?: (
    worktreePath: string,
    terminalId: string,
  ) => { commandSessionId: string; cliName: string } | undefined;
  resolveCommandSession?: (
    id: string,
  ) => { terminalId: string; worktreePath: string } | undefined;
  browserPath?: string;
  manifest?: Manifest;
  fetcher?: Fetcher;
}
type Config = Pick<
  Status,
  "source" | "browserPath" | "browserName" | "browserVersion" | "allowNoSandbox"
> & {
  defaultAgentPermission?: Status["defaultAgentPermission"];
  allowedWorktreeOrigins: Record<string, string[]>;
  verified?: boolean;
  diagnostics?: Status["diagnostics"];
};
type Install = RequestParamsByMethod["browserPreview.install"];
function empty(): Config {
  return { allowNoSandbox: false, allowedWorktreeOrigins: {} };
}
async function size(path: string): Promise<number> {
  const info = await lstat(path).catch(() => undefined);
  if (!info) return 0;
  if (!info.isDirectory()) return info.size;
  let bytes = 0;
  for (const name of await readdir(path).catch(() => []))
    bytes += await size(join(path, name));
  return bytes;
}

export class Installation {
  readonly root: string;
  readonly options: BrowserPreviewManagerOptions;
  readonly manifest?: Manifest;
  readonly sessions: () => Status["activeSessions"];
  readonly shares: () => Status["activeShares"];
  config: Config;
  fontConfig?: string;
  #state: Status["state"];
  #progress?: Status["installProgress"];
  #diagnostics?: Status["diagnostics"];
  #detected?: Status["detectedBrowsers"];
  #runtimeBytes?: number;
  #profileBytes?: number;
  #task?: Promise<Status>;
  #controller?: AbortController;
  constructor(
    options: BrowserPreviewManagerOptions,
    sessions: () => Status["activeSessions"],
    shares: () => Status["activeShares"],
  ) {
    this.options = options;
    this.root = join(options.root, "browser-preview");
    this.manifest = options.manifest ?? release;
    this.sessions = sessions;
    this.shares = shares;
    const stored = options.store.browserPreviewConfig();
    this.config = stored ? JSON.parse(stored) : empty();
    this.#state = !this.config.source
      ? "not_installed"
      : this.config.verified
        ? "ready"
        : "error";
    this.#diagnostics = this.config.diagnostics;
  }
  save() {
    this.options.store.saveBrowserPreviewConfig(JSON.stringify(this.config));
  }
  get status(): Status {
    const { source, browserPath, browserName, browserVersion, allowNoSandbox } =
      this.config;
    return {
      state: this.#state,
      platform,
      source,
      browserPath,
      browserName,
      browserVersion,
      allowNoSandbox,
      detectedBrowsers: this.#detected ?? [],
      installProgress: this.#progress,
      diagnostics: this.#diagnostics,
      managedDownloadBytes: this.manifest?.bytes,
      managedExtractedBytes: this.manifest?.extractedBytes,
      diskUsageBytes: this.#runtimeBytes,
      profileDataBytes: this.#profileBytes,
      activeSessions: this.sessions(),
      defaultAgentPermission: this.config.defaultAgentPermission ?? "view",
      activeShares: this.shares(),
      maxSessions: 4,
    };
  }
  async read() {
    this.#detected ??= await detectBrowsers(false, this.options.browserPath);
    [this.#runtimeBytes, this.#profileBytes] = await Promise.all(
      ["runtime", "profiles"].map((name) => size(join(this.root, name))),
    );
    return this.status;
  }
  changed() {
    this.options.publish(this.status);
  }
  async reset() {
    await rm(join(this.root, "runtime"), { recursive: true, force: true });
    this.config = empty();
    this.save();
    this.#state = "not_installed";
    this.#diagnostics = undefined;
    this.fontConfig = undefined;
    this.#runtimeBytes = 0;
    this.#profileBytes = 0;
    this.changed();
  }
  cancel() {
    if (this.#controller && this.#progress?.canCancel !== false) {
      this.#progress = {
        ...this.#progress,
        stage: "canceling",
        canCancel: false,
      };
      this.#controller.abort();
      this.changed();
    }
    return this.#task ?? Promise.resolve(this.status);
  }
  setDefaultAgentPermission(
    permission: NonNullable<Status["defaultAgentPermission"]>,
  ) {
    this.config.defaultAgentPermission = permission;
    this.save();
    this.changed();
    return this.status;
  }
  async setAllow(allow: boolean) {
    if (process.platform !== "linux")
      throw new ReadingFailure("invalid_request", "Linux only");
    if (this.#task) await this.#task;
    this.config.allowNoSandbox = allow;
    if (this.config.source) {
      this.config.verified = false;
      this.#state = "error";
    }
    this.save();
    this.changed();
    return this.install();
  }
  install(request?: Install) {
    if (this.#task) return this.#task;
    if (!request && !this.config.browserPath)
      return Promise.resolve(this.status);
    const controller = (this.#controller = new AbortController());
    this.#task = this.#run(controller.signal, request).finally(() => {
      this.#task = undefined;
      this.#controller = undefined;
    });
    return this.#task;
  }
  async #run(signal: AbortSignal, request?: Install) {
    const previous = this.#state;
    this.#state = "installing";
    const progress = (value: NonNullable<Status["installProgress"]>) => {
      if (signal.aborted) return;
      const prev = this.#progress;
      this.#progress = value;
      // Publish one update per displayed percent, keeping exact bytes in status.
      if (
        value.stage !== "downloading" ||
        prev?.stage !== value.stage ||
        Math.floor(((value.downloadedBytes ?? 0) * 100) / value.totalBytes!) !==
          Math.floor(((prev.downloadedBytes ?? 0) * 100) / value.totalBytes!)
      )
        this.changed();
    };
    const next = { ...this.config };
    let created: string | undefined;
    try {
      if (request?.source === "managed") {
        const release = this.manifest;
        if (!release) throw new Error("unsupported_platform");
        progress({
          stage: "downloading",
          downloadedBytes: 0,
          totalBytes: release.bytes,
          canCancel: true,
        });
        next.browserPath = await installRuntime(
          this.root,
          release,
          signal,
          (value) => {
            if (value.stage === "extracting")
              created = join(this.root, "runtime", release.version);
            progress(value);
          },
          this.options.fetcher,
        );
        next.browserName = "Chrome for Testing";
        next.browserVersion = release.version;
        next.source = "managed";
        this.#runtimeBytes = release.extractedBytes;
      }
      progress({ stage: "checking", canCancel: true });
      signal.throwIfAborted();
      if (request?.source === "system") {
        this.#detected = await detectBrowsers(true, this.options.browserPath);
        const browser = request.browserPath
          ? this.#detected.find((b) => b.path === request.browserPath)
          : this.#detected[0];
        if (!browser)
          throw new ReadingFailure("invalid_request", "Browser not detected");
        next.source = "system";
        next.browserName = browser.name;
        next.browserVersion = browser.version;
        next.browserPath = browser.path;
      }
      const result = await diagnose(
        this.root,
        next.browserPath!,
        next.allowNoSandbox,
        signal,
      );
      signal.throwIfAborted();
      next.allowedWorktreeOrigins = this.config.allowedWorktreeOrigins;
      next.defaultAgentPermission = this.config.defaultAgentPermission;
      next.verified = result.ready;
      next.diagnostics = result.diagnostics;
      this.config = next;
      this.save();
      this.fontConfig = result.fontConfig;
      this.#diagnostics = result.diagnostics;
      this.#state = result.ready ? "ready" : "error";
    } catch (error) {
      if (signal.aborted || error instanceof ReadingFailure) {
        this.#state = previous;
        if (
          created &&
          next.browserPath &&
          next.browserPath !== this.config.browserPath
        ) {
          await rm(created, { recursive: true, force: true });
          this.#runtimeBytes = undefined;
        }
        if (error instanceof ReadingFailure) throw error;
      } else {
        const stage = this.#progress?.stage;
        const kind =
          errorCode(error) === "ENOSPC"
            ? "disk_full"
            : error instanceof Error && error.message === "unsupported_platform"
              ? "unsupported_platform"
              : stage === "downloading"
                ? "download_failed"
                : stage === "verifying" || stage === "extracting"
                  ? "verification_failed"
                  : "launch_failed";
        this.#diagnostics = { kind, message: kind };
        if (kind === "launch_failed" && this.config.source) {
          this.config.verified = false;
          this.config.diagnostics = this.#diagnostics;
          this.save();
        }
        this.#state = "error";
      }
    } finally {
      this.#progress = undefined;
      this.changed();
    }
    return this.status;
  }
}
