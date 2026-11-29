import { spawn } from "node:child_process";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { plistPath } from "./update-macos.mjs";
import { quote, removalScript } from "./uninstall-posix.mjs";

export async function prepareUnregister(unit) {
  const path = plistPath(unit);
  const contents = await readFile(path);
  let removed = false;
  return {
    async remove() {
      await unlink(path);
      removed = true;
    },
    async restore() {
      if (removed) await writeFile(path, contents, { mode: 0o600 });
    },
  };
}

export async function launchRemoval(request) {
  const target = `gui/${process.getuid()}/${request.unit}`;
  const script = removalScript(
    request,
    `launchctl bootout ${quote(target)} || exit
while kill -0 ${process.pid} 2>/dev/null; do sleep 0.1; done`,
    `rm -f -- ${quote(plistPath(request.unit))} || exit`,
  );
  const child = spawn("/bin/sh", ["-c", script], {
    cwd: "/",
    detached: true,
    stdio: "ignore",
  });
  await new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  child.unref();
}
