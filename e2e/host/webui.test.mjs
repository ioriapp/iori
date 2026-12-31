import assert from "node:assert/strict";
import test from "node:test";
import { readFile, symlink, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { runHostTest } from "../../verification/host/process.mjs";
import { webPaths } from "../../apps/host/src/webui/service.ts";

test(
  "HostでWebUIを導入し、登録とサービスの操作・更新・削除を行う",
  { skip: process.platform === "win32" },
  async (t) => {
    const options = {
      distribution: join(import.meta.dirname, "fixtures/webui"),
      async prepareEnvironment(root) {
        await symlink("/usr/bin/gzip", join(root, "bin/gzip"));
      },
    };
    await runHostTest(
      t,
      async ({ client, restart, dataRoot }) => {
        const paths = webPaths(
          join(dataRoot, "iori-host"),
          join(dataRoot, "home"),
        );
        assert.equal(
          (await client.request("host.info")).updateChannel,
          "stable",
        );
        assert.equal((await client.request("webUi.status")).installed, false);
        const { suggestedLocalPort: localPort } = await client.request(
          "webUi.tailscale.status",
        );
        const address = {
          publicUrl: "https://pc.example",
          localPort,
          accessMode: "custom",
          listenScope: "loopback",
        };
        const installed = await client.request("webUi.setup", address);
        assert.equal(installed.running, true);
        assert.deepEqual(installed.hosts, []);
        assert.equal("localHost" in installed, false);
        assert.deepEqual(
          await client.request("host.update.channel.set", {
            channel: "prerelease",
          }),
          { channel: "prerelease" },
        );
        client = await restart();
        const info = await client.request("host.info");
        assert.equal(info.updateChannel, "prerelease");
        assert.deepEqual(info.coLocatedWebUi, {
          installed: true,
          running: true,
          version: "1.0.0",
          publicUrl: address.publicUrl,
        });
        await writeFile(join(paths.data, "hang"), "");
        client = await restart();
        const started = performance.now();
        const events = await client.events();
        const [snapshot, stalled] = await Promise.all([
          events.waitFor((event) => event.type === "snapshot"),
          client.request("host.info"),
        ]);
        assert.ok(performance.now() - started < 3000);
        for (const host of [snapshot.host, stalled]) {
          assert.equal(host.coLocatedWebUi.installed, true);
          assert.equal(host.coLocatedWebUi.running, false);
        }
        await rm(join(paths.data, "hang"));
        assert.equal(
          (await client.request("host.info")).coLocatedWebUi.running,
          true,
        );
        await assert.rejects(
          client.request("webUi.host.add", {
            expectedPublicKey: "f".repeat(64),
          }),
          /host_mismatch/u,
        );
        const paired = await client.request("webUi.host.add", {
          expectedPublicKey: info.publicKey,
        });
        assert.equal(paired.hosts[0].publicKey, info.publicKey);
        const url = "https://changed.example";
        assert.equal(
          (
            await client.request("webUi.changeUrl", {
              ...address,
              publicUrl: url,
            })
          ).publicUrl,
          url,
        );
        const { id, inviteUrl } = await client.request("webUi.invite.create");
        assert.equal(new URL(inviteUrl).origin, url);
        assert.deepEqual(await client.request("webUi.invite.cancel", { id }), {
          cancelled: true,
        });
        assert.equal(
          (await client.request("webUi.invite.status", { id })).status,
          "cancelled",
        );
        const { browsers } = await client.request("webUi.browsers.list");
        await client.request("webUi.browsers.revoke", { id: browsers[0].id });
        assert.deepEqual(await client.request("webUi.browsers.list"), {
          browsers: [],
        });
        assert.equal((await client.request("webUi.stop")).running, false);
        const updated = await client.request("webUi.update", {
          version: "2.0.0",
        });
        assert.equal(updated.version, "2.0.0");
        assert.equal(updated.running, false);
        assert.equal(
          JSON.parse(await readFile(join(paths.data, "channel"), "utf8")),
          "prerelease",
        );
        await client.request("host.update.channel.set", { channel: "stable" });
        assert.equal(
          JSON.parse(await readFile(join(paths.data, "channel"), "utf8")),
          "stable",
        );
        assert.equal((await client.request("webUi.start")).running, true);
        assert.equal((await client.request("webUi.restart")).running, true);
        await client.request("webUi.uninstall", { deleteData: true });
        assert.deepEqual((await client.request("host.info")).coLocatedWebUi, {
          installed: false,
          running: false,
        });
        await assert.rejects(readFile(paths.config), { code: "ENOENT" });
      },
      options,
    );
  },
);
