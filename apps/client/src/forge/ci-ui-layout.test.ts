import { advanceRerunPolls } from "./ci-format.ts";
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
let CiSectionTabs: typeof import("./CiPane.tsx").CiSectionTabs;
let CiDetailHeader: typeof import("./CiPane.tsx").CiDetailHeader;
let handleCiSectionTabKeyDown: typeof import("./CiPane.tsx").handleCiSectionTabKeyDown;

before(async () => {
  installDomStubs();
  server = await createServer({
    root: clientRoot,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent",
  });
  ({ CiSectionTabs, CiDetailHeader, handleCiSectionTabKeyDown } =
    await server.ssrLoadModule("/src/forge/CiPane.tsx"));
});

after(async () => {
  await server?.close();
});

test("CiSectionTabs sets roving tabIndex (0 on active, -1 on inactive) and switches via ArrowLeft/ArrowRight/Home/End", () => {
  const prActiveHtml = renderToStaticMarkup(
    React.createElement(CiSectionTabs, {
      activeSection: "pr",
      prNumber: 42,
      onSelect: () => {},
    }),
  );
  assert.match(prActiveHtml, /role="tablist"/);
  assert.match(
    prActiveHtml,
    /<button[^>]*aria-selected="true"[^>]*tabindex="0"[^>]*data-iori-action="ci-section-pr"/,
  );
  assert.match(
    prActiveHtml,
    /<button[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*data-iori-action="ci-section-ci"/,
  );

  const ciActiveHtml = renderToStaticMarkup(
    React.createElement(CiSectionTabs, {
      activeSection: "ci",
      prNumber: 42,
      onSelect: () => {},
    }),
  );
  assert.match(
    ciActiveHtml,
    /<button[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*data-iori-action="ci-section-pr"/,
  );
  assert.match(
    ciActiveHtml,
    /<button[^>]*aria-selected="true"[^>]*tabindex="0"[^>]*data-iori-action="ci-section-ci"/,
  );

  const events: string[] = [];
  for (const [start, key, expected] of [
    ["pr", "ArrowRight", "ci"],
    ["ci", "ArrowLeft", "pr"],
    ["pr", "ArrowLeft", "ci"],
    ["ci", "ArrowRight", "pr"],
    ["ci", "Home", "pr"],
    ["pr", "End", "ci"],
  ] as const) {
    let prevented = false;
    handleCiSectionTabKeyDown(
      start,
      {
        key,
        preventDefault: () => {
          prevented = true;
        },
      },
      (next) => events.push(`select:${next}`),
      (next) => events.push(`focus:${next}`),
    );
    assert.equal(prevented, true, `${key} should preventDefault`);
    assert.deepEqual(events.slice(-2), [
      `select:${expected}`,
      `focus:${expected}`,
    ]);
  }

  let ignoredPrevented = false;
  handleCiSectionTabKeyDown(
    "pr",
    {
      key: "Tab",
      preventDefault: () => {
        ignoredPrevented = true;
      },
    },
    () => {
      throw new Error("Tab should not select");
    },
    () => {
      throw new Error("Tab should not focus");
    },
  );
  assert.equal(ignoredPrevented, false);
});

test("CiDetailHeader keeps direct buttons on wide screens and moves wrap/open-browser into More menu when compact", () => {
  const baseProps = {
    narrow: false,
    listToggle: React.createElement("button", {
      type: "button",
      "data-iori-action": "ci-back",
    }),
    statusState: "failed" as const,
    title: "build-and-verify-linux-x86_64-release-artifact",
    meta: "failed · 2m 10s · CI",
    showSendFailure: true,
    agentTargets: [
      {
        terminalId: "term-1",
        worktreePath: "/repo",
        label: "Parent",
        isTeamParent: true,
      },
    ],
    showLogControls: true,
    logControlsReady: true,
    wrap: false,
    jobUrl: "https://example.test/runs/1/jobs/2",
    locale: "en",
    onSendFailure: () => {},
    onOpenFind: () => {},
    onToggleWrap: () => {},
    onOpenBrowser: () => {},
  };

  const wideHtml = renderToStaticMarkup(
    React.createElement(CiDetailHeader, { ...baseProps, compact: false }),
  );
  assert.ok(wideHtml.includes('data-iori-action="ci-log-find"'));
  assert.ok(wideHtml.includes('data-iori-action="ci-log-wrap"'));
  assert.ok(wideHtml.includes('data-iori-action="ci-job-open-browser"'));
  assert.ok(wideHtml.includes("Send failure to Agent"));
  assert.ok(!wideHtml.includes('data-iori-action="ci-detail-more"'));

  const compactHtml = renderToStaticMarkup(
    React.createElement(CiDetailHeader, { ...baseProps, compact: true }),
  );
  assert.ok(compactHtml.includes('data-iori-action="ci-detail-more"'));
  assert.ok(compactHtml.includes('aria-label="More actions"'));
  assert.ok(compactHtml.includes('data-iori-action="ci-log-find"'));
  assert.ok(
    compactHtml.includes('data-iori-action="ci-send-failure-to-agent"'),
  );
  assert.ok(!compactHtml.includes(">Send failure to Agent<"));
  assert.ok(!compactHtml.includes('data-iori-action="ci-log-wrap"'));
  assert.ok(!compactHtml.includes('data-iori-action="ci-job-open-browser"'));

  const compactTree = CiDetailHeader({ ...baseProps, compact: true });
  assert.equal(
    collectElements(
      compactTree,
      (el) => el["data-iori-action"] === "ci-log-wrap",
    ).length,
    1,
  );
  assert.equal(
    collectElements(
      compactTree,
      (el) => el["data-iori-action"] === "ci-job-open-browser",
    ).length,
    1,
  );
});

test("再実行後に変化がない実行は12回の問い合わせで再操作できる", () => {
  let pending: ReturnType<typeof advanceRerunPolls> = {
    a: { key: "old", polls: 0 },
  };
  for (let i = 1; i <= 11; i++) pending = advanceRerunPolls(pending);
  assert.ok(pending.a);
  assert.deepEqual(
    advanceRerunPolls({ ...pending, b: { key: "new", polls: 0 } }),
    { b: { key: "new", polls: 1 } },
  );
});
