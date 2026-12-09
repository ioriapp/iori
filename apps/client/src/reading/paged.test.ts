import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { Page } from "./paged.ts";

Object.assign(globalThis, { window: { crypto } });
registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier === "#native-platform"
        ? new URL("../native-platform-tauri.ts", import.meta.url).href
        : specifier,
      context,
    );
  },
});
const { PagedList } = await import("./paged.ts");

test("更新通知が取得より先に届き続けても一覧を表示し、最新世代の取得を区別する", async () => {
  const replies: ((page: Page<string>) => void)[] = [];
  const list = new PagedList<string>(
    () => new Promise((resolve) => replies.push(resolve)),
  );

  list.ensure(0, 0);
  list.refresh();
  replies[0]({ items: ["previous"], total: 1 });
  await setImmediate();
  assert.equal(list.loaded, true);
  assert.equal(list.get(0), "previous");
  assert.equal(list.currentLoaded, false);
  assert.equal(list.get(0, true), undefined);
  assert.equal(
    list.indexOf((item) => item === "previous", true),
    undefined,
  );

  list.refresh();
  replies[1]({ items: ["next"], total: 1 });
  await setImmediate();
  assert.equal(list.get(0), "next");
  assert.equal(list.currentLoaded, false);

  replies[2]({ items: ["current"], total: 1 });
  await setImmediate();
  assert.equal(list.currentLoaded, true);
  assert.equal(list.get(0, true), "current");
  assert.equal(
    list.indexOf((item) => item === "current", true),
    0,
  );
});
