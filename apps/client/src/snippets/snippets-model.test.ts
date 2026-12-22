import assert from "node:assert/strict";
import test from "node:test";
import {
  recordSnippetUse,
  snippetKey,
  visibleSnippets,
} from "./snippets-model.ts";

function host(hostKey: string, names: string[]) {
  return {
    hostKey,
    name: hostKey,
    connected: true,
    snippets: names.map((name, index) => ({
      id: String(index),
      name,
      body: "build report",
      version: 1,
      updatedAt: 0,
    })),
  };
}

test("スニペット名を英字の大小と語順を問わず空白区切りで全語検索する", () => {
  const hosts = [host("a", ["Rebuild API Reports", "Build API", "Report"])];
  assert.deepEqual(
    visibleSnippets(hosts, "a", [], "  REPORT\t  build  ").map(snippetKey),
    ["a:0"],
  );
});

test("現在のHostを優先し、他のHostは表示順、各Host内は使用順と未使用の名前順に並べる", () => {
  const hosts = [
    host("b", ["Build", "Test"]),
    host("a", ["Echo"]),
    host("c", ["Test", "Build", "Add", "Deploy"]),
  ];
  assert.deepEqual(
    visibleSnippets(hosts, "c", ["b:1", "c:3", "c:0"], " ").map(snippetKey),
    ["c:3", "c:0", "c:2", "c:1", "b:1", "b:0", "a:0"],
  );
});

test("挿入したHostとIDだけを使用履歴の先頭へ移し、他のHostの同じIDを残す", () => {
  const [entry] = visibleSnippets([host("a", ["Test"])], "a", [], "");
  const usage = ["b:0", "a:0", "c:0"];
  assert.deepEqual(recordSnippetUse(usage, entry!), ["a:0", "b:0", "c:0"]);
  assert.deepEqual(usage, ["b:0", "a:0", "c:0"]);
});
