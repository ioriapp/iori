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
let ReviewToolbar: typeof import("./MultiDiffStream.tsx").ReviewToolbar;
let isCompactDiffHeader: typeof import("./MultiDiffStream.tsx").isCompactDiffHeader;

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
  ({ ReviewToolbar, isCompactDiffHeader } = await server.ssrLoadModule(
    "/src/git/MultiDiffStream.tsx",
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

test("Review toolbar keeps split on desktop and provides file navigation in the compact menu", () => {
  const triggered: string[] = [];
  const props = {
    locale: "en",
    lead: null,
    split: false,
    wrap: false,
    narrow: false,
    width: 900,
    onSplitChange: () => triggered.push("split"),
    onWrapChange: () => triggered.push("wrap"),
    allClosed: false,
    onToggleAll: () => triggered.push("collapse"),
    disabled: false,
    moveHunk: (direction: string) => triggered.push(direction),
    moveFile: (step: number) => triggered.push(String(step)),
    find: () => triggered.push("find"),
  };
  const wide = renderToStaticMarkup(React.createElement(ReviewToolbar, props));
  for (const id of [
    "git-diff-prev-hunk",
    "git-diff-next-hunk",
    "git-diff-split",
    "git-diff-wrap",
    "open-find",
    "git-diff-prev-file",
    "git-diff-next-file",
  ]) {
    assert.ok(wide.includes(`data-iori-action="${id}"`));
  }
  const narrow = { ...props, narrow: true, width: 390 };
  const html = renderToStaticMarkup(React.createElement(ReviewToolbar, narrow));
  assert.match(html, /data-iori-action="git-review-more"/);
  assert.doesNotMatch(html, /data-iori-action="git-diff-split"/);
  const tree = ReviewToolbar(narrow);
  for (const id of ["git-diff-prev-file", "git-diff-next-file"]) {
    const buttons = collectElements(
      tree,
      (el) => el["data-iori-action"] === id,
    );
    assert.equal(buttons.length, 1);
    (buttons[0]!.onSelect as () => void)();
  }
  assert.deepEqual(triggered, ["-1", "1"]);
});
