import assert from "node:assert/strict";
import test from "node:test";
import { parseReadRequest, ProtocolValidationError } from "@iori/protocol";
import { parseNumstatField } from "./git-reading.ts";

test("numstat preserves tabs and newlines in the entire inline path", () => {
  assert.deepEqual(parseNumstatField("2\t1\tdir/a\tb\nc.txt"), {
    added: "2",
    removed: "1",
    path: "dir/a\tb\nc.txt",
  });
  assert.deepEqual(parseNumstatField("-\t-\ta\tb.bin"), {
    added: "-",
    removed: "-",
    path: "a\tb.bin",
  });
});

test("numstat keeps the empty path that introduces NUL-delimited rename paths", () => {
  assert.deepEqual(parseNumstatField("0\t0\t"), {
    added: "0",
    removed: "0",
    path: "",
  });
});

test("git.changeFingerprints は最大64件の差分を受け取り、範囲外のパスを拒否する", () => {
  const item = { kind: "change", area: "unstaged", path: "src/file.ts" };
  const parse = (items: unknown[]) =>
    parseReadRequest({
      kind: "request",
      operationId: "viewed",
      method: "git.changeFingerprints",
      params: { root: "/repo", items },
    });
  parse(Array(64).fill(item));
  assert.throws(() => parse(Array(65).fill(item)), ProtocolValidationError);
  for (const path of [
    "../escape",
    "/outside",
    "C:\\outside",
    "nested/../../outside",
  ]) {
    assert.throws(() => parse([{ ...item, path }]), ProtocolValidationError);
    assert.throws(
      () => parse([{ ...item, oldPath: path }]),
      ProtocolValidationError,
    );
  }
});
