import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
export const label = "io.github.ioriapp.iori.host";
const domain = () => `gui/${process.getuid()}`;
export const plistPath = (unit) =>
  join(homedir(), "Library/LaunchAgents", unit + ".plist");
const missingJob = (error) =>
  error.code === 113 ||
  error.code === 3 ||
  /could not find service/i.test(error.stderr ?? "");
const jobPid = (job) => Number(/^\s*pid = (\d+)$/m.exec(job)?.[1]);

export async function restart(unit) {
  try {
    await run("launchctl", ["kickstart", "-k", `${domain()}/${unit}`]);
  } catch (error) {
    if (error.signal !== "SIGTERM") throw error;
  }
}

export async function launchUpdate(_request, work) {
  const child = spawn(
    join(work, "node"),
    [join(work, "update.mjs"), join(work, "request.json"), "--bootstrap"],
    {
      detached: true,
      cwd: work,
      stdio: "ignore",
    },
  );
  const exited = new Promise((resolve) => child.once("close", resolve));
  await new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  child.unref();
  return { exited };
}

async function control(storage) {
  const file = join(storage, "control.json");
  try {
    if (!(await lstat(file)).isFile())
      throw new Error("Invalid Host control file");
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function waitForHost(request, oldToken, signal) {
  // Resolve the protocol from the installed bundle, including after rollback.
  const { encodeFrame, decodeFrame, FrameDecoder } = createRequire(
    join(request.bundle, "cli.mjs"),
  )("@iori/protocol");
  for (;;) {
    const config = await control(request.storage);
    if (config && config.token !== oldToken) {
      const socket = createConnection({
        host: "127.0.0.1",
        port: config.port,
        signal,
      });
      try {
        socket.end(
          encodeFrame({
            token: config.token,
            operationId: randomUUID(),
            method: "host.info",
            params: {},
          }),
        );
        const decoder = new FrameDecoder();
        for await (const chunk of socket) {
          for (const frame of decoder.push(chunk)) {
            const response = decodeFrame(frame);
            if (response.ok && response.result.instanceId) return;
          }
        }
      } catch (error) {
        if (!["ECONNREFUSED", "ECONNRESET", "EPIPE"].includes(error.code))
          throw error;
      } finally {
        socket.destroy();
      }
    }
    await delay(200, undefined, { signal });
  }
}

export function adapter(request) {
  const target = `${domain()}/${request.unit}`;
  const inspect = () =>
    run("launchctl", ["print", target]).then(({ stdout }) => stdout);
  return {
    async prepare() {},
    async stop() {
      let job;
      try {
        job = await inspect();
      } catch (error) {
        if (missingJob(error)) return;
        throw error;
      }
      const pid = jobPid(job);
      await run("launchctl", ["bootout", target]).catch((error) => {
        // bootout may return ESRCH after the job was already unregistered.
        if (!missingJob(error)) throw error;
      });
      if (pid) {
        for (;;) {
          try {
            process.kill(pid, 0);
          } catch (error) {
            if (error.code === "ESRCH") break;
            throw error;
          }
          await delay(100);
        }
      }
    },
    async start() {
      const oldToken = (await control(request.storage))?.token;
      await run("launchctl", ["bootstrap", domain(), plistPath(request.unit)]);
      const controller = new AbortController();
      const { signal } = controller;
      async function waitForExit() {
        for (;;) {
          const job = await inspect();
          // Freshly bootstrapped jobs may take time to be scheduled. A recorded
          // exit (including a signal or spawn failure) is conclusive.
          const exit =
            /^\s*last (?:exit code|terminating signal) = (-?\d+|[A-Z][^\n]*)/m.exec(
              job,
            );
          if (!jobPid(job) && exit)
            throw Object.assign(
              new Error("Host exited before becoming ready"),
              { code: exit[1] },
            );
          await delay(200, undefined, { signal });
        }
      }
      try {
        await Promise.race([
          waitForHost(request, oldToken, signal),
          waitForExit(),
        ]);
      } catch (error) {
        error.spawnedHost = true;
        throw error;
      } finally {
        controller.abort();
      }
    },
    async extract(archive, destination) {
      await mkdir(destination, { recursive: true });
      await run("tar", ["-xzf", archive, "-C", destination]);
    },
    async cleanup() {},
  };
}

async function optionalFile(path) {
  try {
    return await readFile(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function installPlist(path, contents) {
  const temporary = path + "." + randomUUID();
  try {
    await writeFile(temporary, contents, { flag: "wx", mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function configure(work, first) {
  const plist = plistPath(label);
  const bundle = join(homedir(), ".local/lib/iori-host");
  const initial = process.env.XDG_DATA_HOME;
  let xdg =
    first && initial?.startsWith("/") && !/\p{Cc}/u.test(initial)
      ? initial
      : undefined;
  const previous = await optionalFile(plist);
  if (!first && previous) {
    const { stdout } = await run("plutil", [
      "-convert",
      "json",
      "-o",
      "-",
      plist,
    ]);
    xdg = JSON.parse(stdout).EnvironmentVariables?.XDG_DATA_HOME;
  }
  const storage = join(
    xdg ?? join(homedir(), "Library/Application Support"),
    "iori-host",
  );
  const log = join(storage, "logs/host.log");
  await mkdir(dirname(log), { recursive: true, mode: 0o700 });
  await writeFile(join(work, "storage"), storage);
  await mkdir(dirname(plist), { recursive: true });
  if (first && previous)
    await writeFile(join(work, "previous.plist"), previous);
  if (!previous || first) {
    const definition = {
      Label: label,
      ProgramArguments: [
        join(bundle, "runtime/node"),
        join(bundle, "cli.mjs"),
        "--launchd",
      ],
      RunAtLoad: true,
      KeepAlive: { SuccessfulExit: false },
      AbandonProcessGroup: true,
      ProcessType: "Interactive",
      ...(xdg ? { EnvironmentVariables: { XDG_DATA_HOME: xdg } } : {}),
      StandardOutPath: log,
      StandardErrorPath: log,
    };
    await writeFile(join(work, "agent.json"), JSON.stringify(definition));
    await run("plutil", [
      "-convert",
      "xml1",
      "-o",
      join(work, "agent.plist"),
      join(work, "agent.json"),
    ]);
  }
}

async function install(work, first) {
  const storage = await readFile(join(work, "storage"), "utf8");
  const bundle = join(homedir(), ".local/lib/iori-host");
  const plist = plistPath(label);
  const request = {
    storage,
    bundle,
    unit: label,
    statusFile: join(work, "result.json"),
    status: {},
  };
  const os = adapter(request);
  const staged = join(work, "host");
  let keepBackup = false;
  try {
    const newPlist = await optionalFile(join(work, "agent.plist"));
    if (first) {
      // rename never moves the bundle inside an existing directory (BSD mv does).
      await rename(staged, bundle);
      try {
        await installPlist(plist, newPlist);
        await os.start();
      } catch (error) {
        // If bootstrap failed because another job already owns the label,
        // it must remain untouched.
        keepBackup = true;
        if (error.spawnedHost) await os.stop();
        await rename(bundle, staged);
        const previous = await optionalFile(join(work, "previous.plist"));
        if (previous) await installPlist(plist, previous);
        else await rm(plist, { force: true });
        keepBackup = false;
        throw error;
      }
    } else {
      if (newPlist) await installPlist(plist, newPlist);
      const { update } = await import("./update.mjs");
      keepBackup = true;
      await update(request, { ...os, async extract() {} }, work);
      const status = JSON.parse(await readFile(request.statusFile, "utf8"));
      keepBackup = status.restored === false;
      if (status.phase !== "succeeded")
        throw new Error(
          `Host update failed at ${status.stage} (${status.osError})`,
        );
    }
    await run("ln", [
      "-sf",
      join(bundle, "iori-host"),
      join(homedir(), ".local/bin/iori-host"),
    ]);
  } finally {
    if (!keepBackup) await rm(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [action, work, first] = process.argv.slice(2);
  if (action === "--configure") await configure(work, first === "true");
  else if (action === "--install") {
    const child = spawn(
      process.execPath,
      [import.meta.filename, "--apply", work, first],
      {
        detached: true,
        cwd: work,
        stdio: ["ignore", "ignore", "inherit"],
      },
    );
    process.exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolve(code ?? 1));
    });
  } else if (action === "--apply") await install(work, first === "true");
}
