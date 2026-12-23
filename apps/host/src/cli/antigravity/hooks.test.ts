import assert from "node:assert/strict";
import test from "node:test";
import { code } from "./definition.ts";
import { hooks } from "./hooks.ts";

test("Antigravity のサブエージェントは親の会話 ID と状態を変更しない", () => {
  const start = { hook_event_name: "SessionStart", conversationId: "main" };
  for (const root of [
    {},
    { rootConversationId: "main" },
    { root_conversation_id: "main" },
  ]) {
    const payload = { ...start, ...root };
    assert.deepEqual(code.session?.(payload), { id: "main" });
    assert.equal(hooks.isSessionStart?.(payload), true);
    assert.deepEqual(hooks.normalize(payload), { state: "idle" });
  }
  for (const root of [
    { rootConversationId: "main" },
    { root_conversation_id: "main" },
  ]) {
    const child = { ...start, conversationId: "child", ...root };
    assert.equal(code.session?.(child), undefined);
    assert.equal(hooks.isSessionStart?.(child), false);
    assert.equal(hooks.normalize(child), undefined);
    assert.equal(
      hooks.normalize({ ...child, hook_event_name: "Stop" }),
      undefined,
    );
  }
});
