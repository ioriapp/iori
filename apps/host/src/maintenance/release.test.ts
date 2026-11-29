import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedReleaseUrl, ReleaseSource } from "./release.ts";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";

const hosts: string[] = JSON.parse(
  readFileSync(
    new URL("../../../../release-redirect-hosts.json", import.meta.url),
    "utf8",
  ),
);
test("Release redirects allow HTTPS distribution origins and exact GitHub asset hosts", () => {
  const source = new URL("https://github.com/example/fork/releases");
  for (const [url, expected] of [
    [
      "https://github.com/example/fork/releases/download/v1.0.0/release.json",
      true,
    ],
    [
      "https://release-assets.githubusercontent.com/github-production-release-asset/123?signature=example",
      true,
    ],
    ["http://release-assets.githubusercontent.com/asset", false],
    ["https://release-assets.githubusercontent.com.attacker.test/asset", false],
    ["https://attacker.test/asset", false],
    ["https://release-assets.githubusercontent.com:444/asset", false],
    ["https://user@release-assets.githubusercontent.com/asset", false],
    [
      "http://github.com/example/fork/releases/download/v1.0.0/release.json",
      false,
    ],
  ] as const)
    assert.equal(allowedReleaseUrl(new URL(url), source, hosts), expected, url);
});

test("macOS selects the Apple Silicon Host from the signed manifest", async (t) => {
  t.mock.property(process, "platform", "darwin");
  const root = await mkdtemp(join(tmpdir(), "iori-release-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  await writeFile(
    join(root, "release-public-key.txt"),
    publicKey.export({ format: "jwk" }).x!,
  );
  const names = ["iori-host-linux-x64.tar.gz", "iori-host-macos-arm64.tar.gz"];
  const manifest = JSON.stringify({
    version: "1.0.0",
    terminalDaemonProtocol: 1,
    assets: names.map((name) => ({ name, size: 123, sha256: "a".repeat(64) })),
  });
  const source = new ReleaseSource(root);
  t.mock.method(
    source,
    "get",
    async (_version: string, name: string) =>
      new Response(
        name === "release.json"
          ? manifest
          : sign(null, Buffer.from(manifest), privateKey),
      ),
  );
  assert.equal((await source.manifest("1.0.0")).asset.name, names[1]);
});
