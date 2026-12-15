import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { registerCleanup } from "../../verification/lifecycle.mjs";
import { waitForOperation } from "../../verification/ui.mjs";
import { command } from "./common.mjs";

async function availableAddress() {
  // Prefer the worktree port, then use the dynamic range without probing the Host.
  for (let port = Number(process.env.IORI_PORT); ; port = 0) {
    const candidate = port || randomInt(49152, 65536);
    if (candidate === 49171) continue;
    const probe = createServer();
    try {
      probe.listen(candidate, "127.0.0.1");
      await once(probe, "listening");
      return `127.0.0.1:${candidate}`;
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
    } finally {
      await probe[Symbol.asyncDispose]();
    }
  }
}

const temporary = await mkdtemp(path.join(tmpdir(), "iori-web-release-"));
const cleanup = registerCleanup(() =>
  rm(temporary, { recursive: true, force: true }),
);
try {
  await command("tar", ["-xzf", process.argv[2], "-C", temporary]);
  const binary = path.join(temporary, "iori-web");
  const env = { XDG_DATA_HOME: path.join(temporary, "data") };
  const listen = await availableAddress();
  const origin = `http://${listen}`;
  await command(
    binary,
    ["config", "set", "--public-url", origin, "--listen", listen],
    { env },
  );
  const server = spawn(binary, ["serve"], { env, stdio: "inherit" });
  const closed = once(server, "close");
  const stop = registerCleanup(async () => {
    server.kill("SIGTERM");
    const [code, signal] = await closed;
    assert.equal(code, 0, `iori-web serve: ${signal ?? code}`);
  });
  try {
    await once(server, "spawn");
    const session = await waitForOperation(
      "iori-web の起動",
      () =>
        fetch(origin + "/api/session", { redirect: "error" }).catch((error) => {
          if (error.cause?.code !== "ECONNREFUSED") throw error;
        }),
      Boolean,
      () =>
        server.signalCode ??
        (server.exitCode === null ? undefined : `exit ${server.exitCode}`),
    );
    assert.equal(session.status, 200, "GET /api/session");
    assert.equal((await session.json()).authenticated, false);
    for (const route of ["/", "/THIRD-PARTY-LICENSES.txt"]) {
      const response = await fetch(origin + route, { redirect: "error" });
      assert.equal(response.status, 200, `GET ${route}`);
      await response.arrayBuffer();
    }
    // Never include the invitation in the build log.
    await command(binary, ["invite"], {
      env,
      stdio: ["ignore", "ignore", "inherit"],
    });
  } finally {
    await stop();
  }
} finally {
  await cleanup();
}
