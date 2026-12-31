import { execFile } from "node:child_process";
import { chmod, lstat, mkdir, rm } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import type { WebUiStatus } from "@iori/protocol";
import { writeFileAtomic } from "../fs/atomic-write.ts";
import { windowsTask } from "./windows.ts";

const errors = [
  "invalid_request",
  "not_running",
  "not_found",
  "invalid_config",
  "invalid_identity",
  "host_unavailable",
  "host_mismatch",
  "control",
  "invite_rejected",
  "connect_failed",
  "invalid_invite",
  "pair_failed",
  "request_failed",
  "verification",
  "source",
  "download",
  "update_failed",
  "unsupported",
  "update_in_progress",
  "external_management",
  "update_storage",
  "invalid_version",
  "not_newer",
  "invalid_release",
  "version_mismatch",
  "release_source",
  "release_not_found",
  "invalid_channels",
  "manifest_hash",
  "asset_size",
  "asset_hash",
  "signature",
  "service",
  "helper",
  "wrong_version",
  "replace",
  "start",
  "stop",
  "invalid_path",
  "port",
  "url",
  "serve",
  "funnel_blocked",
  "configure",
  "already_exists",
  "port_in_use",
  "not_installed",
  "rollback_failed",
] as const;
export function webError(value: unknown) {
  return errors.find((code) => code === value) ?? "control";
}
export class WebUiFailure extends Error {
  readonly code: (typeof errors)[number];
  readonly restored?: boolean;
  constructor(code: (typeof errors)[number], restored?: boolean) {
    super(code);
    this.code = code;
    this.restored = restored;
  }
}

export function run(
  file: string,
  args: string[],
  input?: string,
  env = process.env,
  signal?: AbortSignal,
) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        windowsHide: true,
        encoding: "utf8",
        env,
        ...(signal ? { signal, killSignal: "SIGKILL" as const } : {}),
      },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(stdout.trim());
      },
    );
    child.stdin?.on("error", () => {}).end(input);
  });
}

export function webPaths(hostRoot: string, home = homedir()) {
  const win = process.platform === "win32";
  const linux = process.platform === "linux";
  const root =
    process.platform === "darwin"
      ? join(home, "Library/Application Support")
      : dirname(hostRoot);
  const managed = join(root, "iori-web-managed");
  const directory = linux
    ? join(home, ".local/lib/iori-web-managed")
    : join(managed, "bin");
  const data = linux ? managed : join(managed, "data");
  const unitName = linux
    ? "iori-web-managed.service"
    : win
      ? "iori-web-managed"
      : "io.github.ioriapp.iori.web";
  return {
    hostRoot,
    directory,
    data,
    unitName,
    serviceKind: linux ? "systemd-user" : win ? "windows-task" : "launchd",
    unit: linux
      ? join(home, ".config/systemd/user", unitName)
      : join(home, "Library/LaunchAgents", unitName + ".plist"),
    bin: join(directory, win ? "iori-web.exe" : "iori-web"),
    version: join(directory, "iori-web.version"),
    metadata: join(data, "service-install.json"),
    config: join(data, "config.json"),
    pending: join(directory, "pending-port"),
  };
}
export type WebPaths = ReturnType<typeof webPaths>;
export async function exists(path: string, directory = false) {
  const stat = await lstat(path).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!stat) return false;
  if (directory ? !stat.isDirectory() : !stat.isFile())
    throw new WebUiFailure("invalid_path");
  return true;
}
export async function checkPaths(paths: WebPaths) {
  if (!isAbsolute(paths.bin) || !isAbsolute(paths.data))
    throw new WebUiFailure("invalid_path");
  if (process.platform !== "linux") await exists(dirname(paths.data), true);
  await exists(paths.directory, true);
  await exists(paths.data, true);
  await exists(paths.config);
  await exists(paths.metadata);
  await exists(paths.version);
  return exists(paths.bin);
}
export async function manage(
  paths: WebPaths,
  op: string,
  params: Record<string, unknown> = {},
  signal?: AbortSignal,
) {
  const reply = JSON.parse(
    await run(
      paths.bin,
      ["manage-json", "--data-dir", paths.data],
      JSON.stringify({ op, ...params }),
      { ...process.env, IORI_HOST_DATA_DIR: paths.hostRoot },
      signal,
    ),
  );
  if (reply.ok !== true) {
    throw new WebUiFailure(webError(reply.error));
  }
  return reply.data;
}
export interface WebService {
  prepare(): Promise<void>;
  start(): Promise<void>;
  stop(uninstall: boolean): Promise<void>;
  active(): Promise<boolean>;
  linger(): Promise<Pick<WebUiStatus, "linger" | "lingerCommand">>;
}

function systemdPath(value: string) {
  return (
    '"' +
    value
      .replaceAll("\\", "\\\\")
      .replaceAll('"', '\\"')
      .replaceAll("\n", "\\n")
      .replaceAll("\r", "\\r")
      .replaceAll("%", "%%")
      .replaceAll("$", "$$$$") +
    '"'
  );
}
function xml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function webService(paths: WebPaths): WebService {
  const { unit, unitName, bin, data } = paths;
  const win = process.platform === "win32";
  const linux = process.platform === "linux";
  const domain = "gui/" + process.getuid?.();
  const job = domain + "/" + unitName;
  const systemctl = (...args: string[]) =>
    run("systemctl", ["--user", ...args]);
  const launch = (...args: string[]) => run("/bin/launchctl", args);
  const task = (action: string) =>
    run(
      join(
        process.env.SystemRoot!,
        "System32/WindowsPowerShell/v1.0/powershell.exe",
      ),
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(windowsTask, "utf16le").toString("base64"),
      ],
      undefined,
      { ...process.env, IORI_WEB_ACTION: action },
    );
  return {
    async prepare() {
      if (win) await task("prepare");
      else {
        await mkdir(data, { recursive: true, mode: 0o700 });
        await chmod(data, 0o700);
      }
    },
    async start() {
      if (win) {
        await task("start");
        return;
      }
      await mkdir(dirname(unit), { recursive: true });
      await exists(unit);
      if (linux) {
        await writeFileAtomic(
          unit,
          `[Unit]
Description=iori WebUI
[Service]
ExecStart=${systemdPath(bin)} serve --data-dir ${systemdPath(data)}
Restart=on-failure
[Install]
WantedBy=default.target
`,
        );
        await systemctl("daemon-reload");
        await systemctl("enable", "--now", unitName);
      } else {
        await writeFileAtomic(
          unit,
          `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${unitName}</string>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>Crashed</key><true/></dict>
<key>ProgramArguments</key><array>
<string>${xml(bin)}</string><string>serve</string><string>--data-dir</string><string>${xml(data)}</string>
</array></dict></plist>`,
        );
        if (
          await launch("print", job).then(
            () => true,
            () => false,
          )
        )
          await launch("kickstart", job);
        else await launch("bootstrap", domain, unit);
      }
    },
    async stop(uninstall) {
      if (win) {
        await task(uninstall ? "uninstall" : "stop");
        return;
      }
      if (linux) {
        if (await exists(unit)) {
          await systemctl("disable", "--now", unitName);
          if (uninstall) {
            await rm(unit);
            await systemctl("daemon-reload");
          }
        }
      } else {
        await launch("bootout", job).catch(async (error) => {
          if ([3, 113].includes(error.code)) return;
          if (error.code === 36) {
            while (await this.active()) await setTimeout(200);
            return;
          }
          throw error;
        });
        await rm(unit, { force: true });
      }
    },
    async active() {
      if (win) return (await task("starting")) === "True";
      if (linux)
        return ["running", "start", "start-pre"].includes(
          await systemctl("show", "--property=SubState", "--value", unitName),
        );
      const output = await launch("print", job).catch(() => "");
      return (
        !!output &&
        (/^\s*pid = /mu.test(output) ||
          !/^\s*last (?:exit code = \d|terminating signal = )/mu.test(output))
      );
    },
    async linger() {
      if (!linux) return {};
      const user = userInfo().username;
      const result = await run("loginctl", [
        "show-user",
        user,
        "-p",
        "Linger",
        "--value",
      ]).catch(() => "");
      if (result === "yes") return { linger: "enabled" };
      const name = /^[a-z_][\w.-]*$/iu.test(user)
        ? user
        : "'" + user.replaceAll("'", "'\\''") + "'";
      return {
        linger: result === "no" ? "disabled" : "unknown",
        lingerCommand: "sudo loginctl enable-linger " + name,
      };
    },
  };
}
