import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkMacosStatic } from "./acceptance.mjs";
import { assets } from "./common.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  highestPublishedVersion,
  isNewerThanPublished,
} from "./publication-checks.mjs";

test("published prereleases participate in version ordering, drafts and source releases do not", () => {
  const releases = [
    { tag_name: "v0.1.9", draft: false },
    { tag_name: "v0.1.11", draft: false, prerelease: true },
    { tag_name: "v0.1.99", draft: true },
    { tag_name: "appimage-sources", draft: false, prerelease: true },
    { tag_name: "v0.1.10", draft: false },
  ];
  assert.equal(highestPublishedVersion(releases), "0.1.11");
  assert.equal(isNewerThanPublished("0.1.10", releases), false);
  assert.equal(isNewerThanPublished("0.1.12", releases), true);
  assert.equal(highestPublishedVersion([]), undefined);
  assert.equal(
    highestPublishedVersion([
      { tag_name: "v1.0.0-rc.2" },
      { tag_name: "v1.0.0-rc.10" },
    ]),
    "1.0.0-rc.10",
  );
});

test(
  "macOS 配布物の Host、spawn-helper と iori-web の実行権限、iori.app の位置と DMG を確認する",
  { skip: process.platform === "win32" },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "iori-macos-release-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const host = "iori-host-macos-arm64.tar.gz";
    const web = "iori-web-macos-arm64.tar.gz";
    const app = "iori-macos-arm64.app.tar.gz";
    const dmg = "iori-macos-arm64.dmg";
    for (const name of [host, web, app, dmg]) assert.ok(assets.includes(name));
    const pty = "host/node_modules/node-pty/build/Release";
    const helper = join(dir, pty, "spawn-helper");
    for (const file of [
      "host/iori-host",
      "iori-web",
      "host/runtime/node",
      "host/cli.mjs",
      "host/src/main.js",
      "host/release-version.json",
      pty + "/pty.node",
      pty + "/spawn-helper",
      "iori.app/Contents/Info.plist",
      "iori.app/Contents/MacOS/iori-client",
      dmg,
    ]) {
      await mkdir(join(dir, dirname(file)), { recursive: true });
      await writeFile(join(dir, file), file, { mode: 0o755 });
    }
    const pack = (name, ...args) =>
      execFileSync("tar", ["-czf", name, ...args], { cwd: dir });
    pack(host, "-C", "host", ".");
    pack(web, "iori-web");
    pack(app, "iori.app");
    await checkMacosStatic(dir);
    await chmod(join(dir, "iori-web"), 0o644);
    pack(web, "iori-web");
    await assert.rejects(checkMacosStatic(dir), /iori-web/);
    await chmod(join(dir, "iori-web"), 0o755);
    pack(web, "iori-web");
    await chmod(helper, 0o644);
    pack(host, "-C", "host", ".");
    await assert.rejects(checkMacosStatic(dir), /spawn-helper/);
    await chmod(helper, 0o755);
    pack(host, "-C", "host", ".");
    pack(app, "iori.app", dmg);
    await assert.rejects(checkMacosStatic(dir), /最上位/);
    await rm(join(dir, dmg));
    await assert.rejects(checkMacosStatic(dir), /\.dmg/);
  },
);
