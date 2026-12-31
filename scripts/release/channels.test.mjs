import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildChannels,
  channelAssets,
  promoteChannels,
  verifyChannels,
} from "./channels.mjs";

function fixture() {
  const keys = generateKeyPairSync("ed25519");
  const releases = [];
  const files = new Map();
  let nextId = 0;
  function add(release, name, bytes) {
    const id = ++nextId;
    release.assets.push({ name, id });
    files.set(`/releases/assets/${id}`, bytes);
    return { id };
  }
  function signRelease(version) {
    const bytes = Buffer.from(JSON.stringify({ version, assets: [] }) + "\n");
    return [bytes, sign(null, bytes, keys.privateKey)];
  }
  function release(version, prerelease) {
    const result = {
      id: ++nextId,
      tag_name: "v" + version,
      assets: [],
      prerelease,
      upload_url: "https://example.org/releases/" + version + "{?name}",
    };
    const [bytes, sig] = signRelease(version);
    add(result, "release.json", bytes);
    add(result, "release.json.sig", sig);
    add(result, "updater.json", Buffer.from("{}"));
    releases.push(result);
    return result;
  }
  async function request(url, method, body) {
    if (method === "POST") {
      const [endpoint, name] = url.split("?name=");
      const target = releases.find(
        (r) => r.upload_url.split("{")[0] === endpoint,
      );
      assert.ok(channelAssets.some((file) => file + ".next" === name));
      assert.ok(!target.assets.some((a) => a.name === name));
      return add(target, name, body);
    }
    assert.ok(files.has(url));
    if (method === "GET") return files.get(url);
    const id = Number(url.split("/").at(-1));
    const target = releases.find((r) => r.assets.some((a) => a.id === id));
    const asset = target.assets.find((a) => a.id === id);
    if (method === "PATCH") {
      assert.equal(asset.name, body.name + ".next");
      assert.ok(!target.assets.some((a) => a.name === body.name));
      asset.name = body.name;
      return;
    }
    assert.equal(method, "DELETE");
    assert.ok(channelAssets.includes(asset.name.replace(/\.next$/u, "")));
    target.assets = target.assets.filter((a) => a.id !== id);
    files.delete(url);
  }
  function pair(target) {
    return channelAssets.map((name) =>
      files.get(
        `/releases/assets/${target.assets.find((a) => a.name === name).id}`,
      ),
    );
  }
  return {
    options: { keys, releases, request },
    release,
    signRelease,
    pair,
  };
}

test("公開するチャネル一覧を署名し、元のRelease情報と署名を保持して改変を検知する", async (t) => {
  const { options, release, signRelease } = fixture();
  release("1.0.0", false);
  release("1.0.1", true);
  const directory = await mkdtemp(path.join(tmpdir(), "iori-channels-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const version = "1.0.2";
  const input = signRelease(version);
  const names = ["release.json", "release.json.sig"];
  for (const [i, name] of names.entries())
    await writeFile(path.join(directory, name), input[i]);
  await buildChannels({ ...options, version, directory });
  const read = (name) => readFile(path.join(directory, name));
  assert.deepEqual(await Promise.all(names.map(read)), input);
  const pair = await Promise.all(channelAssets.map(read));
  const parsed = verifyChannels(pair, options.keys.publicKey);
  assert.equal(parsed.stable.version, "1.0.0");
  assert.equal(parsed.prerelease.version, version);
  assert.equal(
    parsed.prerelease.manifestSha256,
    createHash("sha256").update(input[0]).digest("hex"),
  );
  assert.throws(
    () =>
      verifyChannels(
        [Buffer.concat([pair[0], Buffer.from(" ")]), pair[1]],
        options.keys.publicKey,
      ),
    /signature/,
  );
  await assert.rejects(
    buildChannels({ ...options, version: "1.0.3", directory }),
    /mismatch/,
  );
  await writeFile(path.join(directory, names[0]), "{}");
  await assert.rejects(
    buildChannels({ ...options, version, directory }),
    /signature/,
  );
});

test("昇格時に新しいプレリリースを残し、同じ世代の一覧を添付して次の昇格で世代を進める", async () => {
  const { options, release, pair } = fixture();
  const candidate = release("1.0.1", true);
  const latest = release("1.0.2", true);
  options.releases.push(
    { tag_name: "v1.0.3", draft: true },
    { tag_name: "appimage-sources" },
  );
  assert.equal(
    await promoteChannels({ ...options, version: "1.0.1" }),
    candidate,
  );
  assert.deepEqual(pair(candidate), pair(latest));
  const first = verifyChannels(pair(candidate), options.keys.publicKey);
  assert.equal(first.stable.version, "1.0.1");
  assert.equal(first.prerelease.version, "1.0.2");
  candidate.prerelease = false;
  const interrupted = (url, method, body) => {
    if (method === "POST" && url.endsWith("channels.json.sig.next"))
      throw new Error("upload failed");
    return options.request(url, method, body);
  };
  await assert.rejects(
    promoteChannels({ ...options, version: "1.0.2", request: interrupted }),
    /upload failed/,
  );
  assert.deepEqual(pair(candidate), pair(latest));
  await promoteChannels({ ...options, version: "1.0.2" });
  const second = verifyChannels(pair(latest), options.keys.publicKey);
  assert.ok(second.generation > first.generation);
  assert.deepEqual(second.stable, first.prerelease);
  assert.equal(second.prerelease, undefined);
});
