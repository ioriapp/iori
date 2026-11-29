import assert from "node:assert/strict";
import test from "node:test";
import { LineEditorReady } from "./line-editor-ready.ts";

test("distinguishes startup-only and recurring prompt signals", () => {
  const editor = new LineEditorReady();
  assert.equal(editor.scan("\u001b[?103"), undefined);
  assert.equal(editor.scan("4h"), "startup-only");
  assert.equal(editor.scan("\u001b[?200"), undefined);
  assert.equal(editor.scan("4h"), "prompt");
  assert.equal(editor.scan(""), undefined);
});

test("recognizes either OSC prompt terminator across chunks", () => {
  const editor = new LineEditorReady();
  assert.equal(editor.scan("\u001b]133;A"), undefined);
  assert.equal(editor.scan("\u0007"), "prompt");
  assert.equal(editor.scan("\u001b]133;A\u001b"), undefined);
  assert.equal(editor.scan("\\"), "prompt");
  assert.equal(editor.scan(""), undefined);
});

test("prefers the recurring prompt signal when both occur in one chunk", () => {
  const editor = new LineEditorReady();
  assert.equal(editor.scan("\u001b[?1034h\u001b[?2004h"), "prompt");
});
