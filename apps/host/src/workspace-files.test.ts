import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Event, WorkspaceFilesSettings } from "@iori/protocol";
import { EventHub } from "./event-hub.ts";
import { handleFileRead } from "./files-reading.ts";
import type {
  HostServices,
  RequestContext,
  MethodRequest,
} from "./handlers/context.ts";
import { handleWorkspaces } from "./handlers/worktrees-folders.ts";
import { watchReading } from "./reading-watch.ts";
import { HostStore } from "./store.ts";
import { workspaceFilesMatcher } from "./workspace-files.ts";

for (const isGit of [false, true]) {
  test(`workspace file exclusions apply to list, find and search (Git: ${isGit}) but not direct reads`, async (t) => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "iori-files-exclude-")),
    );
    t.after(() => rm(root, { recursive: true, force: true }));
    const store = new HostStore(":memory:");
    t.after(() => store.close());
    if (isGit) {
      execFileSync("git", ["init", "--quiet", root]);
      await writeFile(join(root, ".gitignore"), "ignored.txt\n");
      await writeFile(join(root, "ignored.txt"), "needle");
    } else await mkdir(join(root, ".git"));
    await mkdir(join(root, "dist"));
    await writeFile(join(root, "dist", "hidden.txt"), "needle");
    await writeFile(join(root, "visible.txt"), "needle");
    const resolve = (path: string) => workspaceFilesMatcher(store, path);
    const list = (locate: string, path = "") =>
      handleFileRead(
        "files.list",
        { root, path, start: 0, count: 20, locate },
        undefined,
        resolve,
      );
    const find = () =>
      handleFileRead(
        "files.find",
        { root, query: ".txt", start: 0, count: 20 },
        undefined,
        resolve,
      );
    const search = () =>
      handleFileRead(
        "files.searchWorkspace",
        { root, query: "needle", caseSensitive: true },
        undefined,
        resolve,
      );
    assert.equal((await list(".git")).located, undefined);
    assert.deepEqual((await find()).entries.map((entry) => entry.path).sort(), [
      "dist/hidden.txt",
      "visible.txt",
    ]);
    assert.deepEqual(
      (await search()).matches.map((entry) => entry.path).sort(),
      ["dist/hidden.txt", "visible.txt"],
    );
    store.saveWorkspaceFiles(
      { clientPublicKey: "client", operationId: "set" },
      root,
      { "**/.git": false, dist: true },
    );
    const page = await list(".git");
    assert.ok(page.entries.some((entry) => entry.name === ".git"));
    assert.equal(page.entries[page.located!]?.name, ".git");
    assert.equal(page.total, page.entries.length);
    assert.equal((await list("dist")).located, undefined);
    assert.equal((await list("hidden.txt", "dist")).total, 0);
    assert.deepEqual(
      (await find()).entries.map((entry) => entry.path),
      ["visible.txt"],
    );
    assert.deepEqual(
      (await search()).matches.map((entry) => entry.path),
      ["visible.txt"],
    );
    const result = await handleFileRead(
      "files.read",
      { root, path: "dist/hidden.txt", offset: 0, length: 100 },
      undefined,
      resolve,
    );
    assert.equal(
      Buffer.from(result.bytesBase64, "base64").toString(),
      "needle",
    );
  });
}

test("workspace files RPC shares settings with linked worktrees and refreshes their Files watchers", async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "iori-files-rpc-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "main");
  const linked = join(base, "linked");
  execFileSync("git", ["init", "--quiet", root]);
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args]);
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "--allow-empty",
    "-qm",
    "init",
  );
  git("worktree", "add", "-qb", "linked", linked);
  const store = new HostStore(":memory:");
  t.after(() => store.close());
  const events = new EventHub();
  const published: Event[] = [];
  const subscription = events.addSubscription(
    {},
    {
      async write(bytes) {
        published.push(JSON.parse(bytes.subarray(4).toString()));
      },
      async reset() {},
    },
  );
  t.after(() => events.removeSubscription(subscription));
  const host = { store, events } as HostServices;
  async function request(
    request: MethodRequest<"workspace.files.get" | "workspace.files.set">,
  ) {
    let response: unknown;
    const context = {
      operation: {
        clientPublicKey: "client",
        operationId: request.operationId,
      },
      stream: {
        async write(bytes: Buffer) {
          response = JSON.parse(bytes.subarray(4).toString());
        },
        async finish() {},
      },
    } as RequestContext;
    await handleWorkspaces(host, context, request);
    return response;
  }
  const get = (path: string) =>
    request({
      kind: "request",
      operationId: "get",
      method: "workspace.files.get",
      params: { path },
    });
  assert.deepEqual(await get(linked), {
    ok: true,
    result: { workspacePath: root, exclude: {} },
  });
  const notifications: {
    root: string;
    scope: "files" | "file" | "git";
    paths: string[] | undefined;
  }[] = [];
  const pending = Promise.withResolvers<void>();
  const stops: (() => void)[] = [];
  t.after(() => stops.forEach((stop) => stop()));
  for (const [path, scope] of [
    [root, "files"],
    [linked, "files"],
    [linked, "file"],
    [linked, "git"],
  ] as const) {
    stops.push(
      await watchReading(
        path,
        scope,
        async (paths) => {
          notifications.push({ root: path, scope, paths });
          if (notifications.length === 6) pending.resolve();
        },
        (error) => {
          throw error;
        },
      ),
    );
  }
  const settings: WorkspaceFilesSettings = {
    workspacePath: root,
    exclude: { dist: true },
  };
  assert.deepEqual(
    await request({
      kind: "request",
      operationId: "set",
      method: "workspace.files.set",
      params: { path: linked, exclude: settings.exclude },
    }),
    { ok: true, result: settings },
  );
  assert.deepEqual(await get(root), { ok: true, result: settings });
  assert.deepEqual(published, [
    { type: "workspace.files.changed", workspacePath: root, settings },
  ]);
  await pending.promise;
  assert.deepEqual(
    notifications.slice(4).sort((a, b) => a.root.localeCompare(b.root)),
    [
      { root: linked, scope: "files", paths: undefined },
      { root, scope: "files", paths: undefined },
    ],
  );
});
