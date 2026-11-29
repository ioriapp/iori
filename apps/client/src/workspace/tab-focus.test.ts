import assert from "node:assert/strict";
import test from "node:test";
import {
  canTakeDockFocus,
  isCurrentFocusRequest,
  selectedTabFocus,
  tabActivationTakesFocus,
} from "./tab-focus.ts";

test("arrow navigation does not move focus from the tab; mouse, pen and keyboard activation do", () => {
  assert.equal(tabActivationTakesFocus(false, ""), false);
  for (const pointer of ["mouse", "pen", ""])
    assert.equal(tabActivationTakesFocus(true, pointer), true);
  assert.equal(tabActivationTakesFocus(true, "touch"), false);
});

test("only an explicit PC Terminal selection requests focus", () => {
  assert.equal(selectedTabFocus("terminal", true, true, false), "terminal");
  assert.equal(selectedTabFocus("terminal", true, false, false), undefined);
  assert.equal(selectedTabFocus("terminal", true, true, true), undefined);
  assert.equal(selectedTabFocus("files", false, true, false), undefined);
});

test("a request belongs only to the active tab in its original workspace", () => {
  const request = { scope: "one", tabId: "terminal", nonce: 1 };
  assert.equal(isCurrentFocusRequest(request, "one", "terminal"), true);
  assert.equal(isCurrentFocusRequest(request, "one", "files"), false);
  assert.equal(isCurrentFocusRequest(request, "two", "terminal"), false);
  assert.equal(isCurrentFocusRequest(undefined, "one", "terminal"), false);
});

test("a search field or popup and subsequent focus choices retain input", () => {
  const unchanged = {
    protectedInput: false,
    unchanged: true,
    insideTarget: false,
    previousHidden: false,
    bodyFocused: false,
  };
  assert.equal(canTakeDockFocus(unchanged), true);
  assert.equal(
    canTakeDockFocus({
      ...unchanged,
      protectedInput: true,
      insideTarget: true,
    }),
    false,
  );
  assert.equal(canTakeDockFocus({ ...unchanged, unchanged: false }), false);
  assert.equal(
    canTakeDockFocus({
      ...unchanged,
      unchanged: false,
      bodyFocused: true,
      previousHidden: true,
    }),
    true,
  );
});
