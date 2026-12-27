import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveDefaultHostName,
  sanitizeAutoHostName,
} from "./default-host-name.ts";

test("macOSではコンピュータ名を優先し、その末尾の.localも残す", async () => {
  const name = await resolveDefaultHostName({
    platform: "darwin",
    hostname: () => "dev.local",
    readMacComputerName: async () => "開発用のMac.local\n",
  });
  assert.equal(name, "開発用のMac.local");
});

test("macOSでコンピュータ名が取れない場合はホスト名の末尾の.localだけを1回除き、空ならMacを使う", async () => {
  for (const readMacComputerName of [
    async () => {
      throw new Error("scutil failed");
    },
    async () => " \u202e\n",
  ]) {
    const name = (raw: string) =>
      resolveDefaultHostName({
        platform: "darwin",
        hostname: () => raw,
        readMacComputerName,
      });
    assert.equal(await name("dev.local.LOCAL"), "dev.local");
    assert.equal(await name("dev.local.example"), "dev.local.example");
    assert.equal(await name(".local"), "Mac");
  }
});

test("WindowsとLinuxではホスト名を使い、取得できなければOS名を使う", async () => {
  for (const [platform, fallback] of [
    ["win32", "Windows"],
    ["linux", "Linux"],
  ] as const) {
    const name = (hostname: () => string) =>
      resolveDefaultHostName({ platform, hostname });
    assert.equal(await name(() => "dev.local"), "dev.local");
    assert.equal(await name(() => " "), fallback);
    assert.equal(
      await name(() => {
        throw new Error("hostname failed");
      }),
      fallback,
    );
  }
});

test("自動取得したHost名から制御文字、双方向制御文字、前後の空白を除く", () => {
  assert.equal(sanitizeAutoHostName("  開\0発\u202e用\n "), "開発用");
  assert.equal(sanitizeAutoHostName("\u2066\n "), undefined);
  assert.equal(sanitizeAutoHostName(undefined), undefined);
});

test("Host名は63コードポイント以内で絵文字や結合文字を分割せずに切り詰める", () => {
  const prefix = "🌐".repeat(62);
  assert.equal(sanitizeAutoHostName(prefix + "🌐a"), prefix + "🌐");
  assert.equal(sanitizeAutoHostName(prefix + "👩‍💻"), prefix);
  assert.equal(sanitizeAutoHostName(prefix + "e\u0301"), prefix);
  assert.equal(sanitizeAutoHostName(prefix + " a"), prefix);
  assert.equal(
    sanitizeAutoHostName("e" + "\u0301".repeat(63)),
    "e" + "\u0301".repeat(62),
  );
});
