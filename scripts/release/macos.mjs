import { local as verificationLocal } from "../../verification/native/local.mjs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { root, output, command } from "./common.mjs";
import { lockEntry } from "../../verification/native/locks.mjs";
import { runMacosBeforeBuildHook } from "../../verification/native/macos.mjs";
import { createSourceArchive } from "../../verification/native/source.mjs";

await lockEntry(import.meta.url);
const { host, home } = verificationLocal.macos;
const only = ["--host-only", "--client-only", "--web-only"].filter((flag) =>
  process.argv.includes(flag),
);
if (only.length > 1)
  throw new Error(
    "--host-only、--client-only、--web-only は同時に指定できません",
  );
const buildHost = !only.length || only[0] === "--host-only";
const buildClient = !only.length || only[0] === "--client-only";
const buildWeb = !only.length || only[0] === "--web-only";
const remote = `${home}/.local/iori-release-build-${Date.now()}`;
// build.mjs owns the shared git archive. Only standalone runs package the worktree.
const releaseArchive = process.env.IORI_RELEASE_MACOS_ARCHIVE;
const archive = releaseArchive ?? path.join(output, "macos-source.tar");
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
const ssh = (script) => command("ssh", [host, script]);
const assets = [];
await mkdir(output, { recursive: true });
let failure;
try {
  await ssh(`mkdir -p ${quote(remote)}`);
  if (!releaseArchive) await createSourceArchive(root, archive);
  await command("scp", [archive, `${host}:${remote}/source.tar`]);
  await runMacosBeforeBuildHook();
  await ssh(`set -eu
cd ${quote(remote)}
tar -mxf source.tar
export COPYFILE_DISABLE=1
rm source.tar
node --input-type=module -e 'import { refreshSourceMtimes } from "./verification/native/source.mjs"; await refreshSourceMtimes(".")'
export CARGO_TARGET_DIR=${quote(`${home}/.local/iori-cache/cargo-target`)}
pnpm install --frozen-lockfile --store-dir ${quote(`${home}/Library/pnpm/store`)}
${
  buildHost
    ? `node verification/native/node-pty.mjs
pnpm --filter @iori/host build:native
node scripts/release/host.mjs host
tar -czf iori-host-macos-arm64.tar.gz -C host .`
    : ""
}
${
  buildClient
    ? `rm -rf "$CARGO_TARGET_DIR/release/bundle/macos"
${releaseArchive ? "IORI_RELEASE_BUILD=1 " : ""}pnpm --filter @iori/client tauri build --bundles app
tar -czf iori-macos-arm64.app.tar.gz -C "$CARGO_TARGET_DIR/release/bundle/macos" iori.app
mkdir dmg-stage
cp -R "$CARGO_TARGET_DIR/release/bundle/macos/iori.app" dmg-stage/
ln -s /Applications dmg-stage/Applications
hdiutil create -volname iori -srcfolder dmg-stage -ov -format UDZO iori-macos-arm64.dmg
rm -rf dmg-stage`
    : ""
}
${
  buildWeb
    ? `export CARGO_TARGET_DIR=${quote(`${home}/.local/iori-cache/cargo-target-web`)}
${releaseArchive ? "IORI_RELEASE_BUILD=1 " : ""}pnpm --filter @iori/client build:web
cargo build --manifest-path apps/web/Cargo.toml --release --features embed-web --locked
tar -czf iori-web-macos-arm64.tar.gz -C "$CARGO_TARGET_DIR/release" iori-web`
    : ""
}
`);
  if (buildHost) assets.push("iori-host-macos-arm64.tar.gz");
  if (buildWeb) assets.push("iori-web-macos-arm64.tar.gz");
  if (buildClient)
    assets.push("iori-macos-arm64.dmg", "iori-macos-arm64.app.tar.gz");
  for (const asset of assets)
    await command("scp", [
      `${host}:${remote}/${asset}`,
      path.join(output, asset),
    ]);
} catch (error) {
  failure = error;
  throw error;
} finally {
  const cleanup = await Promise.allSettled([
    ...(!releaseArchive ? [rm(archive, { force: true })] : []),
    ssh(`rm -rf -- ${quote(remote)}`),
  ]);
  for (const result of cleanup) {
    if (result.status !== "rejected") continue;
    if (!failure) throw result.reason;
    console.error(
      "macOS build の一時ファイルを削除できませんでした:",
      result.reason,
    );
  }
}
