import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareSigning } from "../../verification/updates/keys.mjs";
import { checkUpdaterStatic } from "./acceptance.mjs";
import { assets, releaseSource } from "./common.mjs";
import { writeUpdater } from "./updater.mjs";
import { test } from "node:test";
import {
  parsePreviousArgs,
  selectPreviousRelease,
} from "./previous-release.mjs";

const mixedReleases = [
  {
    tag_name: "v0.1.124",
    draft: false,
    prerelease: false,
    published_at: "2026-11-15T12:00:00Z",
  },
  {
    tag_name: "v0.1.123",
    draft: false,
    prerelease: true,
    published_at: "2026-11-15T10:00:00Z",
  },
  {
    tag_name: "v0.1.107",
    draft: true,
    prerelease: false,
    published_at: "2026-11-14T10:00:00Z",
  },
  {
    tag_name: "appimage-sources",
    draft: false,
    prerelease: true,
    published_at: "2026-11-15T11:00:00Z",
  },
  {
    tag_name: "v0.1.106",
    draft: false,
    prerelease: false,
    published_at: "2026-11-10T10:00:00Z",
  },
  {
    tag_name: "v0.1.105",
    draft: false,
    prerelease: false,
    published_at: "2026-11-08T10:00:00Z",
  },
];

test("指定が無いときは pre-release を含む公開済みの最新を選び、現在のバージョン自身と draft は除く", () => {
  const selected = selectPreviousRelease(mixedReleases, {
    currentVersion: "0.1.124",
  });
  assert.equal(selected?.tag_name, "v0.1.123");
  assert.equal(
    selectPreviousRelease(
      [{ tag_name: "v0.1.124", draft: false, prerelease: false }],
      { currentVersion: "0.1.124" },
    ),
    undefined,
  );
});

test("stable 指定は pre-release と現在のバージョンを除いた最新の安定バージョンを選ぶ", () => {
  const selected = selectPreviousRelease(mixedReleases, {
    currentVersion: "0.1.124",
    previous: "stable",
  });
  assert.equal(selected?.tag_name, "v0.1.106");

  const withSemverPrerelease = [
    {
      tag_name: "v0.1.120-rc.1",
      draft: false,
      prerelease: false,
      published_at: "2026-11-12T00:00:00Z",
    },
    ...mixedReleases,
  ];
  assert.equal(
    selectPreviousRelease(withSemverPrerelease, {
      currentVersion: "0.1.124",
      previous: "stable",
    })?.tag_name,
    "v0.1.106",
  );

  assert.throws(
    () =>
      selectPreviousRelease(
        mixedReleases.filter((item) => item.prerelease),
        { currentVersion: "0.1.124", previous: "stable" },
      ),
    /安定バージョン/,
  );
});

test("バージョン指定はそのバージョンを返し、見つからない場合と現在のバージョン自身はエラーになる", () => {
  assert.equal(
    selectPreviousRelease(mixedReleases, {
      currentVersion: "0.1.124",
      previous: "v0.1.106",
    })?.tag_name,
    "v0.1.106",
  );
  assert.equal(
    selectPreviousRelease(mixedReleases, {
      currentVersion: "0.1.124",
      previous: "0.1.123",
    })?.tag_name,
    "v0.1.123",
  );
  assert.throws(
    () =>
      selectPreviousRelease(mixedReleases, {
        currentVersion: "0.1.124",
        previous: "v0.1.999",
      }),
    /見つかりません/,
  );
  assert.throws(
    () =>
      selectPreviousRelease(mixedReleases, {
        currentVersion: "0.1.124",
        previous: "v0.1.107",
      }),
    /見つかりません/,
  );
  assert.throws(
    () =>
      selectPreviousRelease(mixedReleases, {
        currentVersion: "0.1.124",
        previous: "v0.1.124",
      }),
    /現在のバージョン/,
  );
});

test("parsePreviousArgs は位置を問わず --previous を取り出し、不正な指定を拒否する", () => {
  assert.deepEqual(parsePreviousArgs(["/tmp/host.tar.gz"]), {
    previous: undefined,
    args: ["/tmp/host.tar.gz"],
  });
  assert.deepEqual(
    parsePreviousArgs(["--previous=stable", "/tmp/host.tar.gz"]),
    {
      previous: "stable",
      args: ["/tmp/host.tar.gz"],
    },
  );
  assert.deepEqual(
    parsePreviousArgs(["--windows", "/tmp/release", "--previous=v0.1.106"]),
    {
      previous: "v0.1.106",
      args: ["--windows", "/tmp/release"],
    },
  );
  assert.deepEqual(
    parsePreviousArgs(["--previous", "0.1.106", "/tmp/host.tar.gz"]),
    {
      previous: "v0.1.106",
      args: ["/tmp/host.tar.gz"],
    },
  );
  assert.throws(() => parsePreviousArgs(["--previous="]), /空です/);
  assert.throws(() => parsePreviousArgs(["--previous"]), /値がありません/);
  assert.throws(() => parsePreviousArgs(["--previous=vv0.1.106"]), /不正です/);
  assert.throws(
    () => parsePreviousArgs(["--previous=stable", "--previous=v0.1.106"]),
    /重複/,
  );
});

test("macOS 追加前の Client の公開鍵で全 OS の更新ファイルを検証する", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "iori-updater-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pubkey = await prepareSigning(dir, "Linux");
  const conf = { plugins: { updater: { pubkey } } };
  const configDir = join(dir, "apps/client/src-tauri");
  await mkdir(configDir, { recursive: true });
  await writeFile(join(configDir, "tauri.conf.json"), JSON.stringify(conf));
  await writeFile(
    join(dir, "release-version.json"),
    JSON.stringify({ version: "1.0.1" }),
  );
  const windows = "windows-x86_64";
  const mac = "darwin-aarch64";
  const previous = {
    [windows]: "iori-setup-windows-x64.exe",
    "linux-x86_64-deb": "iori-linux-x64.deb",
    "linux-x86_64-appimage": "iori-linux-x64.AppImage",
  };
  const previousUpdater = {
    platforms: Object.fromEntries(
      Object.entries(previous).map(([platform, name]) => [
        platform,
        { url: `${releaseSource}/download/v1.0.0/${name}` },
      ]),
    ),
  };
  t.mock.method(globalThis, "fetch", async (url) =>
    Response.json(url.endsWith("/updater.json") ? previousUpdater : conf),
  );
  const current = { ...previous, [mac]: "iori-macos-arm64.app.tar.gz" };
  for (const name of Object.values(current)) {
    assert.ok(assets.includes(name) && assets.includes(name + ".sig"));
    await writeFile(join(dir, name), name);
  }
  await writeUpdater(dir, "1.0.1", join(dir, "signing/updater.key"));
  const file = join(dir, "updater.json");
  const { platforms } = JSON.parse(await readFile(file, "utf8"));
  const check = async (entries) => {
    await writeFile(
      file,
      JSON.stringify({ version: "1.0.1", platforms: entries }),
    );
    await checkUpdaterStatic(
      dir,
      dir,
      { IORI_VERIFICATION_EVIDENCE_ROOT: dir },
      { previousTag: "v1.0.0" },
    );
  };
  await check(platforms);
  for (const [platform, name] of Object.entries(current)) {
    const missing = { ...platforms };
    delete missing[platform];
    await assert.rejects(check(missing), /url または signature/);
    await assert.rejects(
      check({ ...missing, renamed: platforms[platform] }),
      /想定外の platform/,
    );
    for (const url of [
      platforms[platform].url + ".other",
      "https://example.com/" + name,
    ])
      await assert.rejects(
        check({ ...platforms, [platform]: { ...platforms[platform], url } }),
        /URL/,
      );
    await writeFile(join(dir, name), "changed");
    await assert.rejects(check(platforms), /署名の本体検証/);
    await writeFile(join(dir, name), name);
  }
  previousUpdater.platforms[mac] = {
    url: `${releaseSource}/download/v1.0.0/${current[mac]}`,
  };
  await check(platforms);
  previousUpdater.platforms[windows].url += ".other";
  await assert.rejects(check(platforms), /配布物名/);
  conf.plugins.updater.pubkey = "different";
  await assert.rejects(check(platforms), /公開鍵/);
});
