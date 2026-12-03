import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { optionalLocal } from "./local.mjs";

export async function runMacosBeforeBuildHook(
  hookPath = optionalLocal("macos", "beforeBuildHook"),
) {
  if (!hookPath) return { ran: false, reason: "not-configured" };
  try {
    await access(hookPath);
  } catch (error) {
    if (error.code === "ENOENT")
      return { ran: false, reason: "missing", path: hookPath };
    throw error;
  }
  console.log(`[macos] beforeBuildHook: ${hookPath}`);
  await new Promise((resolve, reject) => {
    const child = spawn(hookPath, [], { stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) =>
      code === 0
        ? resolve()
        : reject(new Error(`${hookPath} exit ${signal ?? code}`)),
    );
  });
  return { ran: true, path: hookPath };
}
