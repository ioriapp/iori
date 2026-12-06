import assert from "node:assert/strict";
import test from "node:test";
import { parseLocalhostUrl } from "./port-forward.ts";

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
