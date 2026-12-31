import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MaintenanceStatus, TerminalSummary } from "@iori/protocol";
import { MaintenanceManager } from "./manager.ts";
import { ReleaseSource } from "./release.ts";
import { WebUiFailure } from "../webui/service.ts";
import { HostStore } from "../store.ts";

test("Hostのチャネルを保存し、古い世代のチャネル一覧を拒否する", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-updates-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "host.sqlite");
  const first = new HostStore(file);
  assert.equal(first.updateChannel(), "stable");
  first.setUpdateChannel("prerelease");
  assert.equal(first.acceptReleaseGeneration("prerelease", 3), true);
  first.close();
  const next = new HostStore(file);
  t.after(() => next.close());
  assert.equal(next.updateChannel(), "prerelease");
  assert.equal(next.acceptReleaseGeneration("stable", undefined), false);
  assert.equal(next.acceptReleaseGeneration("stable", 2), false);
  assert.equal(next.acceptReleaseGeneration("prerelease", 2), false);
  assert.equal(next.acceptReleaseGeneration("prerelease", 3), true);
  assert.equal(next.acceptReleaseGeneration("stable", 4), true);
  assert.equal(next.acceptReleaseGeneration("prerelease", 3), false);
});

async function fixture(t: TestContext, version = "1.0.0") {
  const root = await mkdtemp(join(tmpdir(), "iori-maintenance-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bundle = join(root, "bundle");
  await mkdir(bundle);
  for (const name of [
    "update",
    "update-linux",
    "update-macos",
    "update-windows",
    "stop-windows",
    "move-bundle",
  ])
    await writeFile(join(bundle, name + ".mjs"), "");
  const terminal: TerminalSummary = {
    id: "shell",
    state: "running",
    createdAt: 1,
    shell: "bash",
    title: "Shell",
    cwd: root,
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
  };
  const state = {
    web: "1.0.0",
    failure: false,
    succeed: false,
    launched: false,
    newWork: false,
    busy: false,
  };
  class Source extends ReleaseSource {
    override async manifest(target: string) {
      return {
        version: target,
        terminalDaemonProtocol: 1,
        asset: { name: "host", size: 1, sha256: "" },
      };
    }
    override async download() {
      state.busy = state.newWork;
      return "host";
    }
  }
  const done = Promise.withResolvers<MaintenanceStatus>();
  const manager = new MaintenanceManager(
    root,
    version,
    {
      bundle,
      async restart() {
        assert.fail();
      },
      async launchRemoval() {
        assert.fail();
      },
      async launchUpdate(request) {
        state.launched = true;
        if (state.succeed) {
          // Older updaters only add the outcome to the status they receive.
          const status = request.status as MaintenanceStatus;
          await writeFile(
            request.statusFile as string,
            JSON.stringify({ ...status, phase: "succeeded" }),
          );
          return { exited: Promise.resolve() };
        }
        throw new Error("Host updater could not start");
      },
    },
    () => [terminal],
    (status) => {
      if (status.phase === "succeeded" || status.phase === "failed")
        done.resolve(status);
    },
    {
      async shellActivity() {
        return { busy: state.busy };
      },
      workGeneration: () => "work",
      child: () => undefined,
    },
    undefined,
    {
      async summary() {
        return { installed: true, version: state.web, running: false };
      },
      async update(target) {
        if (state.failure) throw new WebUiFailure("start", true);
        state.web = target!;
        return { installed: true, running: false, hosts: [], version: target };
      },
    },
    new Source(bundle),
  );
  await manager.initialize();
  t.after(() => manager.close());
  async function execute() {
    await manager.execute("client", "operation", "update", {
      version: "2.0.0",
      includeCoLocatedWebUi: true,
      canContinue: false,
      hasOpenTerminals: true,
      targets: [],
    });
    return done.promise;
  }
  return { manager, state, execute };
}
test("Hostだけが最新なら同居WebUIだけを更新してTerminalを止めない", async (t) => {
  const { manager, state, execute } = await fixture(t, "2.0.0");
  const plan = await manager.plan("update", "2.0.0", true);
  assert.deepEqual(plan.coLocatedWebUi, {
    version: "1.0.0",
    targetVersion: "2.0.0",
    running: false,
  });
  assert.equal(plan.canContinue, true);
  assert.equal((await execute()).phase, "succeeded");
  assert.equal(state.web, "2.0.0");
  assert.equal(state.launched, false);
});
test("WebUIの復元後もHostを更新し、旧更新処理から引き継いだ結果に完了した対象を残す", async (t) => {
  const { manager, state, execute } = await fixture(t);
  state.failure = true;
  state.succeed = true;
  const result = await execute();
  assert.equal(state.launched, true);
  assert.equal(result.phase, "succeeded");
  assert.equal(result.webUiError, "start");
  assert.equal(result.webUiRestored, true);
  assert.deepEqual(result.completed, ["host"]);
  const { status } = await manager.lookup("client", "operation");
  assert.deepEqual(status, result);
});
test("Hostが最新ならWebUIの起動失敗と復元を返し、Hostの入れ替えを始めない", async (t) => {
  const { manager, state, execute } = await fixture(t, "2.0.0");
  assert.equal(
    (await manager.plan("update", "2.0.0")).coLocatedWebUi,
    undefined,
  );
  state.failure = true;
  const status = await execute();
  assert.equal(status.phase, "failed");
  assert.equal(status.stage, "webUi");
  assert.equal(status.reason, "start");
  assert.equal(status.restored, true);
  assert.equal(state.launched, false);
});
test("同居WebUIだけが更新され、Hostの入れ替えに失敗すれば完了した対象を残す", async (t) => {
  const { state, execute } = await fixture(t);
  const status = await execute();
  assert.equal(status.phase, "failed");
  assert.deepEqual(status.completed, ["webUi"]);
  assert.equal(state.launched, true);
});
test("ダウンロード中に開始した作業を止めずに更新計画を返す", async (t) => {
  const { state, execute } = await fixture(t);
  state.newWork = true;
  const status = await execute();
  assert.equal(status.phase, "failed");
  assert.equal(status.plan?.targets[0]?.id, "shell");
  assert.equal(state.launched, false);
});
