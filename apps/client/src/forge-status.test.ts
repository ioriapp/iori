import assert from "node:assert/strict";
import test from "node:test";
import { React, flushSync, testRoot } from "./navigation-test-support.ts";
const { useForgeStatus, forgeKey } = await import("./forge-status.ts");
const { connection } = await import("./connection.ts");

test("連続したforge.changedを1回で反映し、同じ内容の再送では更新しない", (t) => {
  const { root } = testRoot(t);
  let receive!: Parameters<typeof connection.subscribeHostEvents>[0];
  t.mock.method(
    connection,
    "subscribeHostEvents",
    (listener: typeof receive) => {
      receive = listener;
      return () => true;
    },
  );
  const frames: FrameRequestCallback[] = [];
  Object.assign(globalThis, {
    requestAnimationFrame: (callback: FrameRequestCallback) =>
      frames.push(callback),
    cancelAnimationFrame: () => {},
  });
  const views: ReturnType<typeof useForgeStatus>[] = [];
  function Probe() {
    const statuses = useForgeStatus([], undefined, undefined, true);
    React.useLayoutEffect(() => {
      views.push(statuses);
    }, [statuses]);
    return null;
  }
  flushSync(() => root.render(React.createElement(Probe)));
  const change = (path: string, state: "running" | "passed") =>
    flushSync(() =>
      receive("host", {
        type: "forge.changed",
        path,
        status: { checks: { state, url: "https://example.com" } },
      }),
    );
  change("/a", "running");
  change("/b", "running");
  change("/a", "passed");
  assert.equal(frames.length, 1);
  flushSync(() => frames.shift()!(0));
  assert.equal(views.length, 2);
  assert.equal(views[1][forgeKey("host", "/a")].checks?.state, "passed");
  assert.equal(views[1][forgeKey("host", "/b")].checks?.state, "running");
  change("/a", "passed");
  assert.equal(frames.length, 0);
});
