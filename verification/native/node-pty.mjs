import { local as verificationLocal } from "./local.mjs";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { constants, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export async function checkWindowsNodePty(root) {
  const require = createRequire(path.resolve(root, "package.json"));
  const utilities = require.resolve("node-pty/lib/utils");
  // Use node-pty's own loader so the check follows its build/prebuild priority.
  const loaded = require(utilities).loadNativeModule("conpty");
  const native = createRequire(utilities).resolve(loaded.dir + "/conpty.node");
  const exports = Object.keys(loaded.module);
  const missing = [
    "terminateJob",
    "listJobProcessIds",
    "assignCurrentProcessToJob",
  ].filter((name) => typeof loaded.module[name] !== "function");
  if (missing.length)
    throw new Error(
      `Windows node-ptyの静的検査に失敗しました: ${native} にpatchのexportsがありません: ${missing.join(", ")}`,
    );
  const consoleList = require(utilities).loadNativeModule(
    "conpty_console_list",
  );
  const consoleListNative = createRequire(utilities).resolve(
    consoleList.dir + "/conpty_console_list.node",
  );
  if (typeof consoleList.module.getConsoleProcessList !== "function")
    throw new Error(
      `Windows node-ptyの静的検査に失敗しました: ${consoleListNative} にgetConsoleProcessListがありません`,
    );
  const result = {
    native,
    exports,
    sha256: createHash("sha256")
      .update(await readFile(native))
      .digest("hex"),
  };
  console.log(JSON.stringify({ nodePty: result }));
  return result;
}

export async function checkMacosNodePty(root) {
  let native;
  try {
    const require = createRequire(path.resolve(root, "package.json"));
    const utilities = require.resolve("node-pty/lib/utils");
    // Follow the same loader and helper location as unixTerminal.js.
    const loaded = require(utilities).loadNativeModule("pty");
    native = createRequire(utilities).resolve(loaded.dir + "/pty.node");
  } catch (error) {
    throw new Error("macOS node-ptyのpty.nodeを読み込めません", {
      cause: error,
    });
  }
  const directory = path.dirname(native);
  if (
    path.basename(directory) !== "Release" ||
    path.basename(path.dirname(directory)) !== "build"
  )
    throw new Error(
      `macOS node-ptyはソースからビルドしたbuild/Releaseのpty.nodeを使用してください: ${native}`,
    );
  const spawnHelper = path.join(directory, "spawn-helper");
  try {
    await access(spawnHelper, constants.X_OK);
  } catch (error) {
    throw new Error(
      `macOS node-ptyのspawn-helperが存在しないか、実行権限がありません: ${spawnHelper}`,
      { cause: error },
    );
  }
  const result = { native, spawnHelper };
  console.log(JSON.stringify({ nodePty: result }));
  return result;
}

async function rebuildWindowsNodePty() {
  const { windowsPnpm } = await import("./remote.mjs");
  const python =
    verificationLocal.windows.home +
    "\\iori-e0\\tools\\python-3.14.10\\tools\\python.exe";
  if (!existsSync(python))
    throw new Error(
      `${verificationLocal.windows.host} に node-gyp 用の Python がありません: ${python}`,
    );
  // Explicit rebuild reruns the lifecycle even if pnpm restored a side-effects
  // cache. prebuild.js removes upstream prebuilds with this environment setting;
  // node-gyp rebuild and post-install.js then build and arrange patched sources.
  await new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [windowsPnpm, "--filter", "@iori/host", "rebuild", "node-pty"],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          npm_config_build_from_source: "true",
          npm_config_python: python,
        },
      },
    );
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(
            new Error(`Windows node-ptyのsource buildが失敗しました: ${code}`),
          ),
    );
  });
  await checkWindowsNodePty("apps/host");
}

async function rebuildMacosNodePty() {
  await new Promise((resolve, reject) => {
    const child = spawn(
      "pnpm",
      ["--filter", "@iori/host", "rebuild", "node-pty"],
      {
        stdio: "inherit",
        env: { ...process.env, npm_config_build_from_source: "true" },
      },
    );
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(
            new Error(`macOS node-ptyのソースビルドに失敗しました: ${code}`),
          ),
    );
  });
  await checkMacosNodePty("apps/host");
}

if (process.argv[1] === import.meta.filename) {
  if (process.platform === "darwin") await rebuildMacosNodePty();
  else await rebuildWindowsNodePty();
}
