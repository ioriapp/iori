import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import semver from "semver";
import {
  parseMinisignPublicKey,
  verifyMinisignArtifact,
} from "../../scripts/release/acceptance.mjs";
import {
  command,
  root,
  version as current,
} from "../../scripts/release/common.mjs";
import {
  updaterPlatforms,
  writeUpdater,
} from "../../scripts/release/updater.mjs";
import { registerCleanup } from "../lifecycle.mjs";
import { local } from "../native/local.mjs";
import { lockEntry } from "../native/locks.mjs";
import { runMacosBeforeBuildHook } from "../native/macos.mjs";
import { gate, sh } from "../native/remote.mjs";
import { createSourceArchive } from "../native/source.mjs";
import {
  endpoint,
  prepareTls,
  startDistribution,
  verificationReleaseSource,
  verificationSource,
} from "./distribution.mjs";
import { prepareSigning } from "./keys.mjs";

const dmg = "iori-macos-arm64.dmg";
const platform = "darwin-aarch64";
const asset = updaterPlatforms[platform];
const next = semver.inc(current, "patch");
const configPath = "verification/updates/tauri.conf.json";
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

async function prepareSource(work, tls, pubkey) {
  const archive = join(work, "source.tar");
  const config = await readJson(join(root, configPath));
  config.plugins.updater = { pubkey };
  config.bundle.macOS = { signingIdentity: "-" };
  const updates = "apps/client/src-tauri/src/updates";
  const files = {
    [configPath]: JSON.stringify(config),
    [`${updates}/mod.rs`]: await verificationSource(
      root,
      await readFile(join(tls, "ca.pem"), "utf8"),
    ),
    [`${updates}/release.rs`]: await verificationReleaseSource(root),
    "release-source.txt": endpoint("macOS").source + "\n",
  };
  // Overlay only the modified source files. Private keys remain on the LXC.
  for (const [name, content] of Object.entries(files)) {
    const file = join(work, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  await command("tar", ["-rf", archive, "-C", work, ...Object.keys(files)]);
  return { archive, productName: config.productName };
}

async function buildPair(directory, work, { archive, productName }) {
  const { host, home, user } = local.macos;
  gate({ devices: [host], requireFreePorts: false });
  const remote = `${home}/.local/iori-client-update-${randomUUID()}`;
  const ssh = (script) =>
    command("ssh", [
      "-o",
      "BatchMode=yes",
      host,
      `set -eu
test "$(uname -s)" = Darwin
test "$(id -un)" = ${sh(user)}
test "$HOME" = ${sh(home)}
${script}`,
    ]);
  const download = (name, folder) =>
    command("scp", ["-B", `${host}:${remote}/${name}`, folder]);
  await ssh(`mkdir -m 700 ${sh(remote)}`);
  const cleanup = registerCleanup(() =>
    ssh(`rm -rf -- ${sh(remote)}
test ! -e ${sh(remote)}`),
  );
  try {
    await command("scp", ["-B", archive, `${host}:${remote}/source.tar`]);
    await runMacosBeforeBuildHook();
    await ssh(`cd ${sh(remote)}
tar -mxf source.tar
rm source.tar
export COPYFILE_DISABLE=1
export CARGO_TARGET_DIR="$HOME/.local/iori-cache/cargo-target"
pnpm install --frozen-lockfile --store-dir "$HOME/Library/pnpm/store"
bundle="$CARGO_TARGET_DIR/release/bundle/macos"
app=${sh(productName + ".app")}
build_client() {
  printf '{"version":"%s"}\\n' "$1" > release-version.json
  node --input-type=module -e 'import { refreshSourceMtimes } from "./verification/native/source.mjs"; await refreshSourceMtimes(".")'
  pnpm --filter @iori/client tauri build --bundles app --config "$PWD/${configPath}"
  test "$(plutil -extract CFBundleShortVersionString raw "$bundle/$app/Contents/Info.plist")" = "$1"
  codesign -dvvvv "$bundle/$app" 2> "$2.codesign"
}
build_client ${sh(current)} current
mkdir dmg-stage
mv "$bundle/$app" dmg-stage/
ln -s /Applications dmg-stage/Applications
hdiutil create -volname ${sh(productName)} -srcfolder dmg-stage -format UDZO ${dmg}
build_client ${sh(next)} next
mv "$bundle/$app" .
tar -czf ${asset} "$app"`);
    await download(dmg, join(directory, "old"));
    await download(asset, join(directory, "assets"));
    const cdhash = {};
    for (const label of ["current", "next"]) {
      const file = label + ".codesign";
      await download(file, work);
      const info = await readFile(join(work, file), "utf8");
      assert.match(info, /^Signature=adhoc$/mu);
      cdhash[label] = info.match(/^CDHash=([a-f0-9]+)$/mu)?.[1];
      assert.ok(cdhash[label], label);
    }
    assert.notEqual(cdhash.current, cdhash.next);
    return cdhash;
  } finally {
    await cleanup();
  }
}

async function signUpdate(directory, pubkey) {
  const assets = join(directory, "assets");
  await writeUpdater(assets, next, join(directory, "signing/updater.key"), {
    [platform]: asset,
  });
  const file = join(assets, "updater.json");
  const updater = await readJson(file);
  const entry = updater.platforms[platform];
  entry.url = `${endpoint("macOS").source}/download/v${next}/${asset}`;
  await writeFile(file, JSON.stringify(updater, null, 2) + "\n");
  const fields = await verifyMinisignArtifact(
    join(assets, asset),
    entry.signature,
    parseMinisignPublicKey(pubkey),
    asset,
    updater.version,
  );
  assert.equal(fields.version, next);
  return { verified: true, url: entry.url };
}

async function build(output) {
  await mkdir(dirname(output), { recursive: true });
  const directory = await mkdtemp(output + "-");
  try {
    await mkdir(join(directory, "old"));
    await mkdir(join(directory, "assets"));
    const work = await mkdtemp(join(directory, "source-"));
    await createSourceArchive(root, join(work, "source.tar"));
    const tls = await prepareTls(directory, "macOS");
    const pubkey = await prepareSigning(directory, "macOS");
    const source = await prepareSource(work, tls, pubkey);
    const cdhash = await buildPair(directory, work, source);
    await rm(work, { recursive: true });
    const updater = await signUpdate(directory, pubkey);
    const state = { current, next, cdhash, updater };
    await writeFile(
      join(directory, "state.json"),
      JSON.stringify(state, null, 2) + "\n",
    );
    await rename(directory, output);
    console.log(JSON.stringify({ output, ...state }));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function serve(directory) {
  const { source } = await readJson(join(directory, "endpoint.json"));
  const server = await startDistribution(directory, { keepCredentials: true });
  registerCleanup(() => server.close());
  server.publish();
  console.log(`${source}/old/${dmg}`);
  console.log(`${source}/latest/download/updater.json`);
}

const { values } = parseArgs({
  options: { output: { type: "string" }, serve: { type: "string" } },
});
await lockEntry(import.meta.url);
if (values.serve !== undefined) await serve(resolve(values.serve));
else
  await build(
    resolve(
      values.output ?? `.local/evidence/macos-client-update/run-${Date.now()}`,
    ),
  );
