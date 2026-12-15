import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { createSourceCopy } from "../../verification/native/source.mjs";
import { output, root } from "./common.mjs";
import { docker, linuxClientImage } from "./linux-client.mjs";

const image = await linuxClientImage();
const archive = "iori-web-linux-x64.tar.gz";
await mkdir(output, { recursive: true });
const source = await mkdtemp(path.join(root, ".local/web-linux-source-"));
try {
  await createSourceCopy(root, source);
  await docker([
    "run",
    "--rm",
    "--init",
    "--memory",
    "4g",
    "--cpus",
    "4",
    "-v",
    `${source}:/source`,
    "-v",
    "iori-web-linux-cargo:/opt/cargo/registry",
    "-v",
    "iori-web-linux-target:/target",
    "-v",
    "iori-web-linux-pnpm:/pnpm-store",
    "-e",
    "CARGO_TARGET_DIR=/target",
    "-e",
    "CI=true",
    "-e",
    "IORI_RELEASE_BUILD=1",
    image,
    "flock",
    "/target/.build.lock",
    "bash",
    "-ec",
    `node --input-type=module -e 'import { refreshSourceMtimes } from "/source/verification/native/source.mjs"; await refreshSourceMtimes("/source");'
pnpm install --frozen-lockfile --store-dir /pnpm-store
pnpm --filter @iori/client build:web
cargo build --manifest-path apps/web/Cargo.toml --release --features embed-web --locked
tar -czf /source/${archive} --mode=0755 -C /target/release iori-web`,
  ]);
  await copyFile(path.join(source, archive), path.join(output, archive));
} finally {
  await rm(source, { recursive: true, force: true });
}
