import { strict as assert } from "node:assert";
import test from "node:test";
import {
  availableEditorsForMode,
  resolveExternalEditorEntry,
} from "./selection.ts";
import type { ExternalEditor } from "./types.ts";

const code: ExternalEditor = {
  id: "code",
  kind: "vscode",
  name: "VS Code",
  path: "/usr/bin/code",
  supportsRemoteSsh: true,
};
const other = { ...code, id: "code2", path: "/opt/code" };
const local: ExternalEditor = {
  id: "idea",
  kind: "intellij-idea",
  name: "IntelliJ IDEA",
  path: "/opt/idea",
  supportsRemoteSsh: false,
};

const entry = (
  patch: Partial<Parameters<typeof resolveExternalEditorEntry>[0]>,
) =>
  resolveExternalEditorEntry({
    mode: "local",
    editorsStatus: "ready",
    editors: [code],
    hasSavedSshDestination: false,
    ...patch,
  });

test("only duplicate editor names need installation paths, after filtering for SSH", () => {
  const editors = [code, other, local];
  assert.deepEqual(
    availableEditorsForMode(editors, "local").map((item) => item.showPath),
    [true, true, false],
  );
  assert.deepEqual(
    availableEditorsForMode(editors, "ssh").map((item) => item.id),
    ["code", "code2"],
  );
  assert.equal(
    availableEditorsForMode([code, local], "ssh")[0].showPath,
    false,
  );
});

test("unknown, failed, empty or ambiguous detection never launches an editor", () => {
  for (const editorsStatus of ["idle", "loading", "error"] as const)
    assert.equal(
      entry({ editorsStatus, defaultEditorId: code.id }).primary.action,
      "dialog",
    );
  for (const editors of [[], [code, other]]) {
    const result = entry({ editors });
    assert.equal(result.primary.labelKey, "Open in External Editor…");
    assert.equal(result.secondary, undefined);
  }
});

test("a missing default requires explicit selection even if only one other editor remains", () => {
  assert.equal(entry({}).primary.action, "direct");
  assert.equal(entry({ defaultEditorId: local.id }).primary.action, "dialog");
  assert.equal(
    entry({
      mode: "ssh",
      hasSavedSshDestination: true,
      defaultEditorId: local.id,
    }).primary.action,
    "dialog",
  );
  const fallback = entry({
    mode: "ssh",
    editors: [local, code],
    hasSavedSshDestination: true,
    defaultEditorId: local.id,
  });
  assert.equal(fallback.primary.editor?.id, code.id);
  assert.equal(fallback.primary.action, "direct");
  assert.equal(fallback.secondary, undefined);
});

test("SSH setup changes the primary action and a second compatible editor enables one-time selection", () => {
  const options = {
    mode: "ssh" as const,
    editors: [local, code, other],
    defaultEditorId: other.id,
  };
  const initial = entry(options);
  assert.equal(initial.primary.labelKey, "Open in {editor}…");
  assert.equal(initial.primary.action, "dialog");
  assert.equal(initial.primary.editor?.id, other.id);
  assert.equal(initial.secondary?.action, "another");
  assert.equal(
    entry({ ...options, hasSavedSshDestination: true }).primary.action,
    "direct",
  );
  assert.equal(entry({ mode: "ssh" }).primary.action, "dialog");
});
