import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import React, { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type ViteDevServer } from "vite";

type ElementProps = Record<string, unknown> & { children?: ReactNode };

function installDomStubs() {
  const globals = globalThis as Record<string, unknown>;
  globals.document ??= {
    addEventListener() {},
    removeEventListener() {},
    documentElement: { dataset: {} },
  };
  globals.window ??= {
    location: { origin: "http://localhost" },
    addEventListener() {},
    removeEventListener() {},
  };
}

function collectElements(
  node: ReactNode,
  predicate: (props: ElementProps) => boolean,
  found: ElementProps[] = [],
): ElementProps[] {
  if (!node || typeof node !== "object") return found;
  if (Array.isArray(node)) {
    for (const item of node) collectElements(item, predicate, found);
    return found;
  }
  if (isValidElement<ElementProps>(node)) {
    if (predicate(node.props)) found.push(node.props);
    if (node.props.children !== undefined) {
      collectElements(node.props.children, predicate, found);
    }
  }
  return found;
}

const clientRoot = path.resolve(import.meta.dirname, "../..");

let server: ViteDevServer;
let GitRemoteBar: typeof import("./GitWriteControls.tsx").GitRemoteBar;
let DiffViewer: typeof import("./DiffViewer.tsx").DiffViewer;
let DiffHeader: typeof import("./DiffViewer.tsx").DiffHeader;
let isCompactDiffHeader: typeof import("./DiffViewer.tsx").isCompactDiffHeader;

before(async () => {
  installDomStubs();
  server = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent",
  });
  ({ GitRemoteBar } = await server.ssrLoadModule(
    "/src/git/GitWriteControls.tsx",
  ));
  ({ DiffViewer, DiffHeader, isCompactDiffHeader } = await server.ssrLoadModule(
    "/src/git/DiffViewer.tsx",
  ));
});

after(async () => {
  await server?.close();
});

test("GitRemoteBar lays out fetch/pull/push in one 3-column row and triggers actions", () => {
  const called: string[] = [];
  const props = {
    locale: "ja",
    ahead: 3,
    behind: 2,
    hasUpstream: true,
    onFetch: () => called.push("fetch"),
    onPull: () => called.push("pull"),
    onPush: () => called.push("push"),
  };

  const html = renderToStaticMarkup(React.createElement(GitRemoteBar, props));
  assert.match(html, /class="[^"]*\bgrid\b[^"]*\bgrid-cols-3\b[^"]*\bgap-1\b/);
  assert.doesNotMatch(html, /\bflex-wrap\b/);
  assert.match(html, /↓2/);
  assert.match(html, /↑3/);

  const tree = GitRemoteBar(props);
  for (const [action, expected] of [
    ["git-fetch", "fetch"],
    ["git-pull", "pull"],
    ["git-push", "push"],
  ] as const) {
    const matches = collectElements(
      tree,
      (el) => el["data-iori-action"] === action,
    );
    assert.equal(matches.length, 1, `expected button ${action}`);
    const button = matches[0]!;
    assert.match(String(button.className), /\bmin-w-0\b/);
    assert.match(String(button.className), /\bpx-1\.5\b/);
    assert.match(String(button.className), /min-h-11/);
    const onClick = button.onClick as (() => void) | undefined;
    assert.equal(typeof onClick, "function");
    onClick?.();
    assert.equal(called.at(-1), expected);
  }
  assert.deepEqual(called, ["fetch", "pull", "push"]);

  const noUpstreamHtml = renderToStaticMarkup(
    React.createElement(GitRemoteBar, { ...props, hasUpstream: false }),
  );
  assert.match(
    noUpstreamHtml,
    /<button[^>]*disabled=""[^>]*data-iori-action="git-pull"/,
  );
});

test("isCompactDiffHeader switches below 480px or when narrow is true", () => {
  assert.equal(isCompactDiffHeader(false, 700), false);
  assert.equal(isCompactDiffHeader(false, 480), false);
  assert.equal(isCompactDiffHeader(false, 479), true);
  assert.equal(isCompactDiffHeader(true, 900), true);
  assert.equal(isCompactDiffHeader(false, 0), false);
});

test("DiffViewer renders direct actions on wide screens and consolidates secondary actions into More menu when narrow", () => {
  const baseProps = {
    transport: { request: async () => ({}) } as never,
    root: "/repo",
    source: {
      kind: "change" as const,
      area: "unstaged" as const,
      path: "src/app.ts",
    },
    absolutePath: "/repo/src/app.ts",
    refreshKey: 0,
    position: { top: 0, query: "" },
    onPosition: () => {},
    wrap: false,
    onWrapChange: () => {},
    locale: "en",
    title: "src/very/long/path/to/component/File.tsx",
    onToggleViewed: () => {},
    onOpenInFiles: () => {},
    onFileHistory: () => {},
    onSplitChange: () => {},
  };

  const wideHtml = renderToStaticMarkup(
    React.createElement(DiffViewer, { ...baseProps, narrow: false }),
  );
  for (const action of [
    "git-diff-split",
    "git-diff-viewed",
    "git-open-in-files",
    "git-diff-wrap",
    "git-file-history",
  ]) {
    assert.ok(
      wideHtml.includes(`data-iori-action="${action}"`),
      `wide diff header should expose ${action}`,
    );
  }
  assert.ok(!wideHtml.includes('data-iori-action="git-diff-more"'));
  // The initial DiffViewer has no text rows to search.
  assert.ok(!wideHtml.includes('data-iori-action="open-find"'));

  const narrowHtml = renderToStaticMarkup(
    React.createElement(DiffViewer, { ...baseProps, narrow: true }),
  );
  assert.ok(narrowHtml.includes('data-iori-action="git-diff-more"'));
  assert.ok(narrowHtml.includes('aria-label="More actions"'));
  assert.ok(!narrowHtml.includes('data-iori-action="open-find"'));
  assert.match(narrowHtml, /min-w-0 flex-1 truncate/);
  for (const action of [
    "git-diff-viewed",
    "git-open-in-files",
    "git-diff-wrap",
    "git-file-history",
    "git-diff-split",
  ]) {
    assert.ok(
      !narrowHtml.includes(`data-iori-action="${action}"`),
      `narrow diff header should not render ${action} directly`,
    );
  }

  const triggered: string[] = [];
  const compactTree = DiffHeader({
    title: "src/app.ts",
    compactHeader: true,
    narrow: false,
    isImage: false,
    hasHunks: true,
    effectiveSplit: false,
    split: false,
    viewed: true,
    wrap: false,
    locale: "en",
    onJumpHunk: (dir) => triggered.push(`hunk:${dir}`),
    onOpenFind: () => triggered.push("find"),
    onSplitChange: () => triggered.push("split"),
    onToggleViewed: () => triggered.push("viewed"),
    onOpenInFiles: () => triggered.push("files"),
    onToggleWrap: () => triggered.push("wrap"),
    onFileHistory: () => triggered.push("history"),
  });

  for (const action of [
    "git-diff-prev-hunk",
    "git-diff-next-hunk",
    "open-find",
    "git-diff-more",
    "git-diff-viewed",
    "git-diff-split",
    "git-open-in-files",
    "git-diff-wrap",
    "git-file-history",
  ]) {
    assert.equal(
      collectElements(compactTree, (el) => el["data-iori-action"] === action)
        .length,
      1,
      `compact DiffHeader tree should contain ${action}`,
    );
  }

  const viewedItem = collectElements(
    compactTree,
    (el) => el["data-iori-action"] === "git-diff-viewed",
  )[0]!;
  assert.equal(viewedItem.checked, true);
  (viewedItem.onCheckedChange as () => void)();
  const openFilesItem = collectElements(
    compactTree,
    (el) => el["data-iori-action"] === "git-open-in-files",
  )[0]!;
  (openFilesItem.onSelect as () => void)();
  assert.deepEqual(triggered, ["viewed", "files"]);
});
