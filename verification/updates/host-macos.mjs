import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createSocket } from "node:dgram";
import {
  access,
  lstat,
  mkdir,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { command, root } from "../../scripts/release/common.mjs";
import {
  adapter,
  label,
  plistPath,
} from "../../scripts/release/update-macos.mjs";
import { quoteShellWord } from "../host/environment.mjs";
import { lockEntry } from "../native/locks.mjs";
import { runMacosHost } from "../native/macos-host.mjs";
import { stopTerminalDaemon } from "../terminal/daemon-process.mjs";
import { waitFor } from "../ui.mjs";
import { prepareHostDistribution } from "./host-distribution.mjs";
import { runReleaseScenario } from "./host-release-scenario.mjs";

const exec = promisify(execFile);
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

if (import.meta.main) {
  await lockEntry(import.meta.url);
  const evidence = resolve(
    process.env.IORI_VERIFICATION_EVIDENCE_ROOT ??
      ".local/evidence/host-update",
    `macos-${Date.now()}-${process.pid}`,
  );
  const summary = {};
  const preflight = async (run) => {
    summary.stage = "launchctl print";
    try {
      await run(
        `printf 'SSH PATH=%s\\n' "$PATH"
for name in brew claude codex opencode gemini gh; do
  if test -x "/opt/homebrew/bin/$name"; then echo "Homebrew: $name"; fi
  command -v "$name" || :
done
launchctl print "gui/$(id -u)" >/dev/null`,
        "preflight.log",
      );
    } catch (error) {
      const message = `検証ユーザーの GUI セッションを確認できないため、Host の導入は開始しませんでした（${error.message}）`;
      await writeFile(
        join(evidence, "result.json"),
        JSON.stringify(
          {
            passed: false,
            waitingFor: summary.stage,
            error: message,
            installed: false,
            cleanupFailures: [],
          },
          null,
          2,
        ),
      );
      throw new Error(message, { cause: error });
    }
    delete summary.stage;
  };
  await runMacosHost(
    evidence,
    summary,
    async ({ run, download }) => {
      try {
        await run(
          `export HOME="$PWD/home" IORI_VERIFICATION_LOCAL="$PWD/.local/verification.json"
exec node --input-type=module -e 'import { verifyUpdate } from "./verification/updates/host-macos.mjs"; await verifyUpdate()'`,
          "update.log",
        );
      } finally {
        await download("result.json");
      }
    },
    preflight,
  );
}

async function archives(unit) {
  await command(process.execPath, ["scripts/release/host.mjs", "host"]);
  // The installer and service share a fixed label. Change only the copy in
  // this run so both generations and the uninstaller address the same job.
  const module = join(root, "host/update-macos.mjs");
  const source = await readFile(module, "utf8");
  assert.ok(source.includes(JSON.stringify(label)));
  await writeFile(
    module,
    source.replace(JSON.stringify(label), JSON.stringify(unit)),
  );
  const targetArchive = join(root, "iori-host-macos-arm64.tar.gz");
  const previousArchive = join(root, "previous.tar.gz");
  const archive = (file) => command("tar", ["-czf", file, "-C", "host", "."]);
  await archive(targetArchive);
  await writeFile(
    join(root, "host/release-version.json"),
    JSON.stringify({ version: "0.0.0" }),
  );
  await archive(previousArchive);
  return { previousArchive, targetArchive };
}

async function install(fixture, unit, data, result) {
  const home = homedir();
  const work = join(root, "install");
  await mkdir(work);
  await mkdir(join(home, ".local/lib"), { recursive: true });
  await mkdir(join(home, ".local/bin"), { recursive: true });
  await rename(fixture.bundle, join(work, "host"));
  const installer = (action) =>
    command(
      join(work, "host/runtime/node"),
      [join(work, "host/update-macos.mjs"), action, work, "true"],
      { env: { ...process.env, XDG_DATA_HOME: data } },
    );
  await installer("--configure");
  const json = join(work, "agent.json");
  const definition = await readJson(json);
  assert.equal(definition.Label, unit);
  // Keep the launchd PATH untouched. Isolate HOME because uninstall also
  // removes the launcher under ~/.local/bin.
  Object.assign(definition.EnvironmentVariables, {
    HOME: home,
    TMPDIR: process.env.TMPDIR,
    IORI_HOST_PORT: String(result.port),
    NODE_EXTRA_CA_CERTS: fixture.ca,
  });
  await writeFile(json, JSON.stringify(definition));
  await command("plutil", [
    "-convert",
    "xml1",
    "-o",
    join(work, "agent.plist"),
    json,
  ]);
  fixture.bundle = join(home, ".local/lib/iori-host");
  result.installStarted = true;
  try {
    await installer("--install");
    result.installed = true;
  } catch (error) {
    result.rolledBack = await programRemoved(fixture.bundle, unit);
    throw error;
  }
}

async function launchEnvironment(target, client) {
  const { stdout } = await exec("launchctl", ["print", target]);
  const path = /^\s*PATH => (.*)$/mu.exec(stdout)?.[1];
  const { clis } = await client.request("cli.list");
  const detected = clis.filter((cli) => !cli.missing).map((cli) => cli.id);
  return { path, detected };
}

async function programRemoved(bundle, unit) {
  for (const file of [
    bundle,
    plistPath(unit),
    join(homedir(), ".local/bin/iori-host"),
  ]) {
    try {
      await lstat(file);
      return false;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return true;
}

async function uninstall(client, bundle, unit, storage) {
  const plan = await client.request("host.uninstall.prepare");
  assert.equal(plan.error, undefined);
  const status = await client.request("host.uninstall", {
    canContinue: plan.canContinue,
    hasOpenTerminals: plan.hasOpenTerminals,
    targets: plan.targets.map((target) => target.id),
    generations: Object.fromEntries(
      plan.targets.map((target) => [target.id, target.generation]),
    ),
    deleteData: false,
  });
  assert.equal(status.phase, "removing");
  const receipt = await waitFor(() =>
    readJson(status.receiptPath).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    }),
  );
  assert.equal(receipt.status.phase, "succeeded");
  assert.ok(await programRemoved(bundle, unit));
  await access(join(storage, "host.sqlite"));
  await access(join(root, "pulse.mjs"));
  return { phase: receipt.status.phase, deleteData: false };
}

// Run only in the transferred source tree, after native add-ons are built.
export async function verifyUpdate() {
  assert.equal(process.platform, "darwin");
  assert.equal(homedir(), join(root, "home"));
  const domain = `gui/${process.getuid()}`;
  const unit = `${label}.verification.${randomUUID()}`;
  const data = join(root, "data");
  const hostRoot = join(data, "iori-host");
  const result = {
    passed: false,
    unit,
    attempts: [],
    stages: {},
    cleanupFailures: [],
  };
  const save = () =>
    writeFile(join(root, "result.json"), JSON.stringify(result, null, 2));
  const checkpoint = async (stage) => {
    result.waitingFor = stage;
    result.stages[stage] = new Date().toISOString();
    await save();
    console.log(stage);
  };
  let fixture, client;
  try {
    await checkpoint("prepare-distribution");
    await mkdir(homedir());
    fixture = await prepareHostDistribution(root, await archives(unit));
    const socket = createSocket("udp4");
    try {
      await new Promise((resolve, reject) => {
        socket.once("error", reject);
        socket.bind(0, "127.0.0.1", resolve);
      });
      result.port = socket.address().port;
    } finally {
      socket.close();
    }
    await checkpoint("install");
    await install(fixture, unit, data, result);
    await checkpoint("connect-old-host");
    const { terminalClient } = await import("../terminal/daemon-client.mjs");
    client = await terminalClient(hostRoot, result.port);
    result.environment = await launchEnvironment(`${domain}/${unit}`, client);
    await runReleaseScenario({
      root,
      hostRoot,
      client,
      fixture,
      result,
      checkpoint,
      runningClis: false,
      shell: "bash",
      shellCommand: "/bin/bash",
      setupTerminal: () =>
        writeFile(
          join(root, "pulse.mjs"),
          "import{writeFileSync}from'node:fs';setInterval(()=>{writeFileSync('pulse.json',JSON.stringify({pid:process.pid}));console.log('MACOS_UPDATE_ACTIVE');},250);\n",
        ),
      pulseCommand: `${quoteShellWord(process.execPath)} pulse.mjs\r`,
    });
    assert.equal(result.before.version, fixture.previous);
    assert.equal(result.plan.canContinue, true);
    await checkpoint("uninstall");
    result.uninstall = await uninstall(client, fixture.bundle, unit, hostRoot);
    delete result.waitingFor;
    result.passed = true;
  } catch (error) {
    result.error = error.message;
    console.error(error);
  } finally {
    for (const [name, cleanup] of [
      ["client", () => client?.close()],
      [
        "launchd",
        () =>
          result.installStarted &&
          !result.rolledBack &&
          adapter({ unit }).stop(),
      ],
      ["daemon", () => result.installStarted && stopTerminalDaemon(hostRoot)],
      ["distribution", () => fixture?.close()],
    ]) {
      try {
        await cleanup();
      } catch (error) {
        result.passed = false;
        result.cleanupFailures.push({ name, error: error.message });
      }
    }
    await save();
    if (!result.passed) process.exitCode = 1;
  }
}
