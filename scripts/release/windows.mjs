import { local as verificationLocal } from "../../verification/native/local.mjs";
import { mkdir, rm, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { root, output, version, command, releaseSource } from "./common.mjs";
import { lockEntry } from "../../verification/native/locks.mjs";
import { gate, windows, ps } from "../../verification/native/remote.mjs";
import {
  windowsEnvironment,
  writeWindows,
} from "../../verification/connection/build.mjs";
import { windowsCache } from "../../verification/native/cache.mjs";
import {
  createSourceArchive,
  windowsSourceMtimes,
} from "../../verification/native/source.mjs";
await lockEntry(import.meta.url);
gate({ devices: [verificationLocal.windows.host], requireFreePorts: false });
await mkdir(output, { recursive: true });
const remote = `${verificationLocal.windows.home}\\iori-development\\release-${Date.now()}`;
const archive = path.join(output, "windows-source.tar");
const buildStateFile =
  process.argv
    .find((arg) => arg.startsWith("--build-state="))
    ?.slice("--build-state=".length) ||
  process.env.IORI_WINDOWS_BUILD_STATE ||
  (process.argv.includes("--keep-build")
    ? path.join(output, "windows-build.json")
    : undefined);
async function timed(name, action) {
  const start = performance.now();
  console.log(`[windows-build] ${name} start ${new Date().toISOString()}`);
  try {
    return await action();
  } finally {
    console.log(
      `[windows-build] ${name} end ${new Date().toISOString()} seconds=${((performance.now() - start) / 1000).toFixed(3)}`,
    );
  }
}
windows(`[IO.Directory]::CreateDirectory(${ps(remote)}) | Out-Null`);
let failure;
try {
  await timed("transfer", async () => {
    await createSourceArchive(root, archive);
    await command("scp", [
      archive,
      `${verificationLocal.windows.host}:${remote.replaceAll("\\", "/")}/source.tar`,
    ]);
  });
  await timed("extract", () => {
    windows(
      `tar -mxf ${ps(remote + "\\source.tar")} -C ${ps(remote)};if($LASTEXITCODE -ne 0){throw 'tar failed'}`,
    );
  });
  await writeWindows(
    remote + "\\build.ps1",
    windowsEnvironment +
      `
$PSNativeCommandUseErrorActionPreference=$false
function Invoke-TimedStep {
  param([string]$Name, [scriptblock]$Action)
  $started = Get-Date
  Write-Host ("[windows-build] {0} start {1}" -f $Name, $started.ToString("o"))
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  try {
    $global:LASTEXITCODE = 0
    & $Action
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  } finally {
    $sw.Stop()
    $ended = Get-Date
    Write-Host ("[windows-build] {0} end {1} seconds={2:F3}" -f $Name, $ended.ToString("o"), $sw.Elapsed.TotalSeconds)
  }
}
Set-Location ${ps(remote)}
Invoke-TimedStep "mtimes" {
${windowsSourceMtimes}
}
$env:CARGO_TARGET_DIR=${ps(windowsCache + "\\cargo-target")}
Invoke-TimedStep "pnpm-install" {
  pnpm install --frozen-lockfile --store-dir ${ps(windowsCache + "\\pnpm-store")}
}
Invoke-TimedStep "node-pty" {
  node verification/native/node-pty.mjs
}
Invoke-TimedStep "host-native" {
  pnpm --filter @iori/host build:native
}
Invoke-TimedStep "host-bundle" {
  node scripts/release/host.mjs host
  if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
  & "$env:WINDIR\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe" /nologo /target:winexe /out:host\\iori-host-background.exe scripts\\release\\launcher.cs
  if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
  Compress-Archive -Path host\\* -DestinationPath iori-host-windows-x64.zip
}
$env:IORI_RELEASE_BUILD="1"
Invoke-TimedStep "client-tauri-nsis" {
  pnpm --filter @iori/client tauri build --bundles nsis
  if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
  Copy-Item -LiteralPath ${ps(windowsCache + "\\cargo-target\\release\\bundle\\nsis\\iori_" + version + "_x64-setup.exe")} -Destination iori-setup-windows-x64.exe
}
Invoke-TimedStep "web" {
  $env:CARGO_TARGET_DIR=${ps(windowsCache + "\\web-cargo-target")}
  pnpm --filter @iori/client build:web
  if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
  cargo build --manifest-path apps/web/Cargo.toml --release --features embed-web --locked
  if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
  Compress-Archive -LiteralPath "$env:CARGO_TARGET_DIR\\release\\iori-web.exe" -DestinationPath iori-web-windows-x64.zip
}
`,
  );
  await timed("build.ps1", () =>
    command("ssh", [
      verificationLocal.windows.host,
      "pwsh",
      "-NoProfile",
      "-EncodedCommand",
      Buffer.from(
        `& pwsh -NoProfile -ExecutionPolicy Bypass -File ${ps(remote + "\\build.ps1")};exit $LASTEXITCODE`,
        "utf16le",
      ).toString("base64"),
    ]),
  );
  await timed("collect", async () => {
    for (const asset of [
      "iori-host-windows-x64.zip",
      "iori-setup-windows-x64.exe",
      "iori-web-windows-x64.zip",
    ])
      await command("scp", [
        `${verificationLocal.windows.host}:${remote.replaceAll("\\", "/")}/${asset}`,
        path.join(output, asset),
      ]);
  });
  const installer = await readFile(
    path.join(root, "scripts/release/install.ps1"),
    "utf8",
  );
  const bundleInstaller = await readFile(
    path.join(root, "scripts/release/install-bundle.ps1"),
    "utf8",
  );
  await writeFile(
    path.join(output, "install.ps1"),
    installer
      .replace("__IORI_RELEASE_SOURCE__", () => releaseSource)
      .replace("# IORI_INSTALL_BUNDLE", () => bundleInstaller),
  );
  if (buildStateFile) {
    await mkdir(path.dirname(buildStateFile), { recursive: true });
    await writeFile(buildStateFile, JSON.stringify({ remote }, null, 2) + "\n");
  }
} catch (error) {
  failure = error;
  throw error;
} finally {
  try {
    await rm(archive, { force: true });
    if (failure || !buildStateFile)
      windows(`cmd.exe /c ${ps('rd /s /q "\\\\?\\' + remote + '"')}`);
  } catch (error) {
    if (!failure) throw error;
    process.stderr.write(
      `Windows buildの片付けに失敗しました: ${error.message}\n`,
    );
  }
}
