import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { webFixture } from "../../../../e2e/host/fixtures/webui.ts";
import { ReleaseSource } from "../maintenance/release.ts";
import { HostStore } from "../store.ts";
import { WebUiManager } from "./manager.ts";
import { describe, type Probes } from "./tailscale.ts";
import { WebUiFailure } from "./service.ts";

const unix = { skip: process.platform === "win32" };
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "iori-webui-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new HostStore(join(root, "host.sqlite"));
  t.after(() => store.close());
  const { options, asset, files } = await webFixture(root);
  const manager = new WebUiManager(
    { ...options, probes: () => options.probes() },
    store,
    {
      publicKey: "a".repeat(64),
      hostName: "Host",
      defaultHostName: "Host",
      os: "Linux",
    },
  );
  const { suggestedLocalPort: localPort } = await manager.tailscale();
  const setup = {
    localPort,
    publicUrl: "https://pc.example",
    accessMode: "custom",
    listenScope: "loopback",
  } as const;
  return {
    manager,
    store,
    root,
    asset,
    files,
    setup,
    options,
    paths: options.paths,
  };
}
test(
  "署名・SHA-256の不一致では導入も更新もせず、サービスの設定と実行状態を保つ",
  unix,
  async (t) => {
    const { manager, asset, files, setup, paths } = await fixture(t);
    for (const file of [
      "channels.json.sig",
      "1.0.0release.json.sig",
      "1.0.0" + asset,
    ]) {
      const data = files.get(file)!;
      data[0] ^= 1;
      await assert.rejects(manager.setup(setup), /verification/u);
      data[0] ^= 1;
      assert.equal((await manager.status()).installed, false);
    }
    const status = await manager.setup(setup);
    assert.equal(status.version, "1.0.0");
    const metadata = JSON.parse(await readFile(paths.metadata, "utf8"));
    assert.match(metadata.installId, /^[a-f0-9-]{36}$/u);
    assert.deepEqual(metadata, {
      schemaVersion: 1,
      installId: metadata.installId,
      serviceKind: paths.serviceKind,
      unitName: paths.unitName,
      executablePath: await realpath(paths.bin),
    });
    files.get("2.0.0" + asset)![0] ^= 1;
    await assert.rejects(manager.update("2.0.0"), /verification/u);
    assert.deepEqual(await manager.status(), status);
  },
);

test(
  "Funnelは導入と招待を拒否し、常時転送の解除だけを案内してデータを残す",
  unix,
  async (t) => {
    const { manager, setup, paths, options } = await fixture(t);
    const key = "pc.example:443";
    const probes: Probes = {
      cli: "tailscale",
      info: { BackendState: "Running", Self: { DNSName: "pc.example." } },
      serve: {
        Foreground: { one: { AllowFunnel: { [key]: true } } },
        Web: {
          [key]: {
            Handlers: { "/": { Proxy: "http://127.0.0.1:" + setup.localPort } },
          },
        },
      },
    };
    options.probes = async () => probes;
    await assert.rejects(manager.setup(setup), /funnel_blocked/u);
    probes.serve!.Foreground = {};
    await manager.setup({ ...setup, accessMode: "tailscale" });
    probes.serve!.AllowFunnel = { [key]: true };
    await assert.rejects(manager.browser("invite_create"), /funnel_blocked/u);
    assert.deepEqual(await manager.uninstall(false), {
      removeCommand: "tailscale serve --https=443 --set-path=/ off",
    });
    assert.equal(
      JSON.parse(await readFile(paths.config, "utf8")).public_url,
      setup.publicUrl,
    );
  },
);

test("一時転送とFunnelのTCP転送を区別し、別のサービスの解除を案内しない", async () => {
  const status = await describe(
    {
      cli: "tailscale",
      info: { Self: { DNSName: "pc.test." } },
      serve: {
        AllowFunnel: { "pc.test:443": true },
        TCP: { 443: { TCPForward: "localhost:8787" } },
        Foreground: {
          session: {
            Web: {
              "pc.test:8443": {
                Handlers: { "/": { Proxy: "127.0.0.1:8787" } },
              },
            },
          },
        },
      },
    },
    8787,
  );
  assert.equal(status.funnelOnTarget, true);
  assert.equal(status.foregroundOnlyOnTarget, true);
  assert.equal(status.removeCommand, undefined);
});

test(
  "旧WebUIの移行で起動できなければ復元し、停止中の移行・自己更新でも停止を保つ",
  unix,
  async (t) => {
    const { manager, setup, paths, options } = await fixture(t);
    await manager.setup(setup);
    const start = options.service.start;
    let starts = 0;
    options.service.start = async () => {
      if (++starts === 1) throw new Error("start");
      await start();
    };
    await assert.rejects(
      manager.update("2.0.0"),
      (error) => error instanceof WebUiFailure && error.restored === true,
    );
    assert.equal((await manager.status()).version, "1.0.0");
    await manager.control("webUi.stop");
    assert.equal((await manager.update("2.0.0")).running, false);
    await writeFile(join(paths.data, "fail"), "");
    await assert.rejects(
      manager.update("3.0.0"),
      (error) => error instanceof WebUiFailure && error.restored === true,
    );
    await rm(join(paths.data, "fail"));
    const updated = await manager.update("3.0.0");
    assert.equal(updated.version, "3.0.0");
    assert.equal(updated.running, false);
    assert.equal(starts, 2);
    assert.equal(
      JSON.parse(await readFile(join(paths.data, "updates.json"), "utf8"))
        .phase,
      "succeeded",
    );
  },
);

async function distribution(t: TestContext) {
  const fixtureData = await fixture(t);
  const { root, files, options } = fixtureData;
  await writeFile(
    join(root, "release-source.txt"),
    "https://github.com/example/iori/releases",
  );
  await writeFile(join(root, "release-redirect-hosts.json"), "[]");
  options.source.get = ReleaseSource.prototype.get;
  const missing = new Map<string, number>();
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL | string) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === "api.github.com")
      return Response.json([{ tag_name: "v1.0.0", draft: false }]);
    const name = pathname.split("/").at(-1)!;
    requests.push(name);
    if (missing.has(name))
      return new Response(null, { status: missing.get(name)! });
    const data = files.get(
      name.startsWith("channels.") ? name : "1.0.0" + name,
    )!;
    return new Response(new Uint8Array(data));
  });
  return { ...fixtureData, missing, requests };
}

test(
  "安定チャネルの初回導入では一覧本体の404だけで署名済みRelease情報を使う",
  unix,
  async (t) => {
    const { manager, setup, files, missing, requests } = await distribution(t);
    missing.set("channels.json", 503);
    await assert.rejects(manager.setup(setup), /source/u);
    missing.clear();
    missing.set("channels.json.sig", 404);
    await assert.rejects(manager.setup(setup), /source/u);
    assert.ok(!requests.includes("release.json"));
    missing.set("channels.json", 404);
    const signature = files.get("1.0.0release.json.sig")!;
    signature[0] ^= 1;
    await assert.rejects(manager.setup(setup), /verification/u);
    signature[0] ^= 1;
    assert.equal((await manager.setup(setup)).version, "1.0.0");
  },
);

test(
  "一覧の検証後は開発チャネルで旧形式への切り替えを拒否し、安定チャネルでは検証済みの安定版を使う",
  unix,
  async (t) => {
    const { manager, setup, store, files, missing, requests } =
      await distribution(t);
    const signature = files.get("1.0.0release.json.sig")!;
    signature[0] ^= 1;
    await assert.rejects(manager.setup(setup), /verification/u);
    signature[0] ^= 1;
    requests.length = 0;
    missing.set("channels.json", 404);
    store.setUpdateChannel("prerelease");
    await assert.rejects(manager.setup(setup));
    assert.ok(!requests.includes("release.json"));
    store.setUpdateChannel("stable");
    assert.equal((await manager.setup(setup)).version, "1.0.0");
  },
);

test("停止したWebUIに古いcontrol.jsonが残っても起動できる", unix, async (t) => {
  const { manager, setup, paths } = await fixture(t);
  await manager.setup(setup);
  await rm(join(paths.data, "running"));
  await writeFile(
    join(paths.data, "control.json"),
    JSON.stringify({ stale: true }),
  );
  assert.equal((await manager.control("webUi.start")).running, true);
});

test(
  "別のブラウザの更新確認で操作IDが消えても更新先のバージョンなら成功する",
  unix,
  async (t) => {
    const { manager, setup, paths } = await fixture(t);
    await manager.setup({ ...setup, version: "2.0.0" });
    await writeFile(join(paths.data, "check"), "");
    assert.equal((await manager.update("3.0.0")).version, "3.0.0");
  },
);
