import assert from "node:assert/strict";
import test from "node:test";
import { localPortMode, parseLocalhostUrl } from "./port-forward.ts";

const host = { publicKey: "host", portForwardingAvailable: true };

test("PCでは同じデバイスのHostだけ直接開き、判定できないHostには転送する", () => {
  const pc = { canPortForward: true, host };
  assert.equal(localPortMode({ ...pc, localHostKey: "host" }), "direct");
  assert.equal(
    localPortMode({ ...pc, host: { ...host, connectionScope: "loopback" } }),
    "direct",
  );
  assert.equal(localPortMode({ ...pc, localHostKey: "other" }), "forward");
  assert.equal(localPortMode(pc), "forward");
  assert.equal(localPortMode({ canPortForward: true }), "original");
  assert.equal(
    localPortMode({ ...pc, host: { publicKey: "host" } }),
    "original",
  );
});

test("WebUIとAndroidはHostがループバック接続でもlocalhostを開かず案内する", () => {
  assert.equal(
    localPortMode({
      canPortForward: false,
      host: { ...host, connectionScope: "loopback" },
      localHostKey: "host",
    }),
    "notice",
  );
});

test("localhost の URL から転送先のポートを取り出す", () => {
  const cases = [
    ["localhost:1420/path?a=1#h", 1420],
    ["127.0.0.1:3000", 3000],
    ["[::1]:5173", 5173],
    ["0.0.0.0:8080", 8080],
    ["http://localhost/foo", 80],
    ["https://localhost/foo", 443],
    ["https://localhost:8443/a?b=2#c", 8443],
  ] as const;
  for (const [url, port] of cases)
    assert.equal(parseLocalhostUrl(url)?.port, port, url);
});

test("直接開くときは0.0.0.0だけを127.0.0.1に変えてポートとパスを保つ", () => {
  for (const url of [
    "https://localhost:8443/a?b=2#c",
    "http://127.0.0.1:3000",
    "http://[::1]:5173/preview",
  ])
    assert.equal(parseLocalhostUrl(url)?.directUrl, url);
  assert.equal(
    parseLocalhostUrl("http://0.0.0.0:8080/a?b=2#c")?.directUrl,
    "http://127.0.0.1:8080/a?b=2#c",
  );
});

test("ローカルアドレスへ書き換えてもスキーム・パス・クエリ・ハッシュを保つ", () => {
  assert.equal(
    parseLocalhostUrl("localhost:1420/path?a=1#h")?.rewrite(4100),
    "http://127.0.0.1:4100/path?a=1#h",
  );
  assert.equal(
    parseLocalhostUrl("https://localhost:8443/a?b=2#c")?.rewrite(4101),
    "https://127.0.0.1:4101/a?b=2#c",
  );
  assert.equal(
    parseLocalhostUrl("http://127.0.0.1:3000")?.rewrite(4102),
    "http://127.0.0.1:4102/",
  );
});

test("ローカル以外の URL と不正な URL は対象にしない", () => {
  for (const url of [
    "https://example.com:8080",
    "https://localhost.example.com:3000",
    "ftp://localhost:21",
    "not a url",
    "localhost:abc",
    "http://localhost:0",
    "http://localhost:65536",
  ])
    assert.equal(parseLocalhostUrl(url), null, url);
});
