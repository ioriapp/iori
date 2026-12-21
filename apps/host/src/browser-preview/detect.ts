import { execFile } from "node:child_process";
import { access, realpath, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, isAbsolute } from "node:path";
import { promisify } from "node:util";
import type { DetectedSystemBrowser } from "@iori/protocol";

const run = promisify(execFile);
function candidates() {
  const list = new Map<string, string>();
  if (process.platform === "win32") {
    for (const dir of [
      process.env.ProgramFiles,
      process.env["ProgramFiles(x86)"],
      process.env.LOCALAPPDATA,
    ]) {
      if (!dir) continue;
      list.set(
        join(dir, "Microsoft", "Edge", "Application", "msedge.exe"),
        "Microsoft Edge",
      );
      list.set(
        join(dir, "Google", "Chrome", "Application", "chrome.exe"),
        "Google Chrome",
      );
    }
  } else if (process.platform === "darwin") {
    for (const dir of ["/Applications", join(homedir(), "Applications")])
      for (const name of ["Google Chrome", "Microsoft Edge", "Chromium"])
        list.set(join(dir, name + ".app", "Contents", "MacOS", name), name);
  } else if (process.platform === "linux") {
    for (const dir of [
      "/usr/bin",
      "/usr/local/bin",
      "/snap/bin",
      ...(process.env.PATH ?? "").split(delimiter).filter((p) => isAbsolute(p)),
    ]) {
      for (const file of [
        "google-chrome",
        "google-chrome-stable",
        "chromium",
        "chromium-browser",
        "microsoft-edge",
        "microsoft-edge-stable",
      ])
        list.set(
          join(dir, file),
          file.startsWith("google")
            ? "Google Chrome"
            : file.startsWith("microsoft")
              ? "Microsoft Edge"
              : "Chromium",
        );
    }
    list.set("/opt/google/chrome/google-chrome", "Google Chrome");
    list.set("/opt/microsoft/msedge/msedge", "Microsoft Edge");
  }
  return list;
}

async function version(path: string) {
  const options = { timeout: 3000, windowsHide: true };
  const result =
    process.platform === "win32"
      ? await run(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-Item -LiteralPath $env:IORI_VERSION_FILE).VersionInfo.ProductVersion",
          ],
          { ...options, env: { ...process.env, IORI_VERSION_FILE: path } },
        )
      : await run(path, ["--version"], options);
  return result.stdout.match(/\d+(?:\.\d+){2,}/u)?.[0];
}

export async function detectBrowsers(
  withVersion: boolean,
  browserPath?: string,
) {
  const found: DetectedSystemBrowser[] = [];
  const seen = new Set<string>();
  const paths = browserPath
    ? new Map([[browserPath, "Chromium"]])
    : candidates();
  for (const [path, name] of paths) {
    const canonical = await realpath(path).catch(() => undefined);
    if (
      !canonical ||
      seen.has(canonical) ||
      !(await stat(path).catch(() => undefined))?.isFile()
    )
      continue;
    if (
      !(await access(path, constants.X_OK).then(
        () => true,
        () => false,
      ))
    )
      continue;
    seen.add(canonical);
    found.push({ id: path, name, path, managedByOs: true });
  }
  // Merely opening Settings must never run a browser.
  if (withVersion)
    await Promise.all(
      found.map(async (browser) => {
        browser.version = await version(browser.path).catch(() => undefined);
      }),
    );
  return found;
}
