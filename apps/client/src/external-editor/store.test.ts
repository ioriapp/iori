import { strict as assert } from "node:assert";
import test from "node:test";
import { createExternalEditorStore } from "./controller.ts";
import type {
  ExternalEditor,
  ExternalEditorOpenRequest,
  ExternalEditorTarget,
} from "./types.ts";

const editor: ExternalEditor = {
  id: "code",
  kind: "vscode",
  name: "VS Code",
  path: "/usr/bin/code",
  supportsRemoteSsh: true,
};
const file: ExternalEditorTarget = {
  hostKey: "host",
  hostLabel: "Build",
  mode: "local",
  targetKind: "file",
  path: "/project/file.ts",
  line: 8,
  column: 10,
};
const remote: ExternalEditorTarget = {
  ...file,
  mode: "ssh",
  remoteOs: "linux",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(
  overrides: Partial<Parameters<typeof createExternalEditorStore>[0]> = {},
) {
  const launches: ExternalEditorOpenRequest[] = [];
  const views = new Map<string, unknown>();
  const store = createExternalEditorStore({
    isProductWeb: false,
    externalEditorsList: async () => [editor],
    openInExternalEditor: async (request) => {
      launches.push(request);
    },
    loadView: async () => null,
    saveView: async (scope, value) => {
      views.set(scope, value);
    },
    ...overrides,
  });
  return { store, launches, views };
}

test("detection runs only on desktop and recovers from failure on refresh", async () => {
  let calls = 0;
  const externalEditorsList = async () => {
    if (++calls === 1) throw new Error();
    return [editor];
  };
  const { store } = setup({ externalEditorsList });
  await setup({ isProductWeb: true, externalEditorsList }).store.initialize(
    "linux",
  );
  await store.initialize(undefined);
  await store.refresh();
  assert.equal(calls, 0);
  await store.initialize("macos");
  assert.equal(store.getSnapshot().editorsStatus, "error");
  await store.refresh();
  assert.equal(store.getSnapshot().editorsStatus, "ready");
  assert.deepEqual(store.getSnapshot().editors, [editor]);
});

test("SSH read failure is retryable and distinct from a missing destination", async () => {
  let fails = true;
  const { store, launches } = setup({
    loadView: async (scope) => {
      assert.equal(scope, "external-editor-ssh:host");
      if (fails) throw new Error();
      return "dev";
    },
  });
  await store.initialize("windows");
  await store.requestOpen(remote, {
    installerDestination: "ssh://user:pass@host",
  });
  assert.equal(store.getSnapshot().destinations.get("host")?.status, "error");
  assert.equal(store.getSnapshot().dialog?.installerDestination, undefined);
  fails = false;
  await store.loadHostSshDestination("host");
  store.closeDialog();
  await store.requestOpen(remote);
  assert.deepEqual(launches, [
    {
      hostKey: "host",
      mode: "ssh",
      remoteOs: "linux",
      targetKind: "file",
      path: file.path,
      line: 8,
      column: 10,
      editorId: "code",
    },
  ]);
});

test("clearing a Host during a save prevents a late write from restoring the destination or launching", async () => {
  const started = deferred<void>();
  const release = deferred<void>();
  const writes: unknown[] = [];
  const { store, launches } = setup({
    saveView: async (scope, value) => {
      assert.equal(scope, "external-editor-ssh:host");
      if (value) {
        started.resolve();
        await release.promise;
      }
      writes.push(value);
    },
  });
  await store.initialize("linux");
  await store.requestOpen(remote);
  const dialog = store.getSnapshot().dialog;
  assert.ok(dialog);
  const launch = store.launch(dialog, editor, { destination: "dev" });
  await started.promise;
  const clear = store.clearHostSshDestination("host");
  release.resolve();
  await Promise.all([launch, clear]);
  assert.deepEqual(writes, ["dev", null]);
  assert.deepEqual(store.getSnapshot().destinations.get("host"), {
    status: "ready",
    value: null,
  });
  assert.equal(launches.length, 0);
});

test("identical launches wait for Files once and warn only when changes remain", async () => {
  const gate = deferred<boolean>();
  const { store, launches } = setup();
  await store.initialize("linux");
  let waits = 0;
  const target = {
    ...file,
    unsavedInFiles: true,
    waitForPendingSave: () => {
      waits++;
      return gate.promise;
    },
  };
  const first = store.requestOpen(target);
  await store.requestOpen(target);
  assert.equal(waits, 1);
  assert.equal(launches.length, 0);
  gate.resolve(false);
  await first;
  assert.equal(launches.length, 1);
  await store.requestOpen({ ...file, waitForPendingSave: async () => true });
  const dialog = store.getSnapshot().dialog;
  assert.ok(dialog?.target.unsavedInFiles);
  assert.equal(launches.length, 1);
  await store.launch(dialog, editor, {});
  assert.equal(launches.length, 2);
});

test("retry saves only the failed step after a destination, launch or preference failure", async () => {
  let saves = 0,
    starts = 0,
    defaults = 0;
  const { store } = setup({
    saveView: async () => {
      if (++saves === 1) throw new Error();
    },
    openInExternalEditor: async () => {
      if (++starts === 1)
        throw new Error(
          JSON.stringify({ code: "launch_failed", message: "failed" }),
        );
    },
  });
  const setDefault = async () => ++defaults > 1;
  await store.initialize("linux");
  await store.requestOpen(remote);
  const dialog = () => {
    const current = store.getSnapshot().dialog;
    assert.ok(current);
    return current;
  };
  await store.launch(dialog(), editor, { destination: "dev", setDefault });
  assert.equal(dialog().failure?.kind, "destination");
  assert.equal(starts, 0);
  await store.launch(dialog(), editor, { destination: "dev", setDefault });
  assert.equal(dialog().failure?.kind, "saved");
  assert.equal(dialog().failure?.code, "launch_failed");
  assert.equal(defaults, 0);
  await store.launch(dialog(), editor, { setDefault });
  assert.equal(dialog().failure?.kind, "preference");
  await store.saveDefault(dialog(), editor, setDefault);
  assert.equal(store.getSnapshot().dialog, undefined);
  assert.deepEqual([saves, starts, defaults], [2, 2, 2]);
});

test("canceling while Files saves prevents a late direct launch", async () => {
  const gate = deferred<boolean>();
  const { store, launches } = setup();
  await store.initialize("linux");
  const opening = store.requestOpen({
    ...file,
    unsavedInFiles: true,
    waitForPendingSave: () => gate.promise,
  });
  const waiting = store.getSnapshot().dialog;
  assert.ok(waiting?.waitingForSave);
  store.closeDialog();
  gate.resolve(false);
  await opening;
  assert.equal(launches.length, 0);
  assert.equal(store.getSnapshot().dialog, undefined);
});
