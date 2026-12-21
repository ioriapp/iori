import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import type { BrowserPreviewDiagnostics as Diagnostics } from "@iori/protocol";
import { CdpClient } from "./cdp-client.ts";

const run = promisify(execFile);
const packages: Record<string, string> = {
  "libasound.so.2": "libasound2",
  "libatk-1.0.so.0": "libatk1.0-0",
  "libatk-bridge-2.0.so.0": "libatk-bridge2.0-0",
  "libatspi.so.0": "libatspi2.0-0",
  "libcups.so.2": "libcups2",
  "libglib-2.0.so.0": "libglib2.0-0",
  "libgobject-2.0.so.0": "libglib2.0-0",
  "libgio-2.0.so.0": "libglib2.0-0",
  "libgtk-3.so.0": "libgtk-3-0",
  "libnspr4.so": "libnspr4",
  "libnss3.so": "libnss3",
  "libnssutil3.so": "libnss3",
  "libsmime3.so": "libnss3",
  "libdbus-1.so.3": "libdbus-1-3",
  "libdrm.so.2": "libdrm2",
  "libgbm.so.1": "libgbm1",
  "libX11.so.6": "libx11-6",
  "libXcomposite.so.1": "libxcomposite1",
  "libXdamage.so.1": "libxdamage1",
  "libXfixes.so.3": "libxfixes3",
  "libXrandr.so.2": "libxrandr2",
  "libxcb.so.1": "libxcb1",
  "libxkbcommon.so.0": "libxkbcommon0",
  "libpango-1.0.so.0": "libpango-1.0-0",
  "libcairo.so.2": "libcairo2",
};
export function linuxFailure(
  stderr: string,
  ldd: string,
  os: string,
): Diagnostics {
  const missingLibraries = [
    ...new Set(
      [...ldd.matchAll(/^\s*(\S+)\s+=> not found/gmu)].map((m) => m[1]!),
    ),
  ];
  if (missingLibraries.length) {
    const id = /^ID="?([\w-]+)/mu.exec(os)?.[1];
    const major = Number(/^VERSION_ID="?(\d+)/mu.exec(os)?.[1]);
    const t64 =
      (id === "ubuntu" && major >= 24) || (id === "debian" && major >= 13);
    const names = new Set<string>();
    for (const lib of missingLibraries) {
      const pkg = packages[lib];
      if (pkg)
        names.add(
          pkg +
            (t64 && /^lib(asound|atk|atspi|cups|glib|gtk)/u.test(pkg)
              ? "t64"
              : ""),
        );
    }
    const suggestedCommand =
      (id === "ubuntu" || id === "debian") && names.size
        ? "sudo apt install " + [...names].join(" ")
        : undefined;
    return {
      kind: "missing_libraries",
      message: missingLibraries.join(", "),
      missingLibraries,
      suggestedCommand,
    };
  }
  const root = /Running as root without --no-sandbox/iu.test(stderr);
  if (root || /No usable sandbox|SUID sandbox|zygote/iu.test(stderr))
    return {
      kind: "sandbox_unavailable",
      message: "sandbox_unavailable",
      sandboxReason: root ? "root" : "apparmor",
      canAllowNoSandbox: true,
    };
  return { kind: "launch_failed", message: "launch_failed" };
}

export async function fontSettings(root: string) {
  const fonts = join(root, "fonts");
  if (!(await readdir(fonts).catch(() => [])).length) return;
  const config = join(root, "fonts.conf");
  const escaped = fonts
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  await writeFile(
    config,
    `<fontconfig><include>/etc/fonts/fonts.conf</include><dir>${escaped}</dir></fontconfig>`,
  );
  return config;
}

export async function diagnose(
  root: string,
  browserPath: string,
  allowNoSandbox: boolean,
  signal: AbortSignal,
) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const linux = process.platform === "linux";
  const fontConfig = linux ? await fontSettings(root) : undefined;
  const missingJapaneseFont =
    linux &&
    (await run("fc-list", [":lang=ja"], {
      signal,
      env: fontConfig
        ? { ...process.env, FONTCONFIG_FILE: fontConfig }
        : process.env,
    }).then(
      (r) => !r.stdout.trim(),
      () => false,
    ));
  const profile = await mkdtemp(join(root, "check-"));
  try {
    signal.throwIfAborted();
    const browser = new CdpClient({
      browserPath,
      allowNoSandbox,
      profile,
      fontConfig,
    });
    const stop = () => {
      void browser.close(true);
    };
    signal.addEventListener("abort", stop, { once: true });
    let diagnostics: Diagnostics | undefined;
    let ready = false;
    try {
      await browser.send("Browser.getVersion");
      ready = true;
    } catch {
      await browser.close();
      signal.throwIfAborted();
      if (linux) {
        const ldd = await run("ldd", [browserPath], { signal }).then(
          (r) => r.stdout,
          () => "",
        );
        const os = await readFile("/etc/os-release", "utf8").catch(() => "");
        diagnostics = linuxFailure(browser.stderr, ldd, os);
      } else diagnostics = { kind: "launch_failed", message: "launch_failed" };
    } finally {
      await browser.close();
      signal.removeEventListener("abort", stop);
    }
    if (missingJapaneseFont)
      diagnostics = {
        ...(diagnostics ?? {
          kind: "missing_libraries",
          message: "missingJapaneseFont",
        }),
        missingJapaneseFont: true,
      };
    return {
      ready,
      fontConfig,
      diagnostics: diagnostics && {
        ...diagnostics,
        executablePath: browserPath,
      },
    };
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
}
