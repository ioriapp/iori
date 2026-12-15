import assert from "node:assert/strict";
import test from "node:test";
import { randomUuid } from "./random-uuid.ts";

test("LAN HTTP clients get distinct v4 UUIDs without crypto.randomUUID", (t) => {
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  t.mock.getter(globalThis, "crypto", () => ({ getRandomValues }));

  const ids = Array.from({ length: 32 }, randomUuid);
  for (const id of ids) {
    assert.match(
      id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  }
  assert.equal(new Set(ids).size, ids.length);
});
