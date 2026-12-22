import assert from "node:assert/strict";
import test from "node:test";
import type { ChildSummary, TerminalSummary } from "@iori/protocol";
import { resolveChildParents } from "./child-parents.ts";

function terminal(
  overrides: Partial<TerminalSummary> & { id: string },
): TerminalSummary {
  return {
    shell: "bash",
    cwd: "/repo",
    title: "Team",
    createdAt: 1,
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
    ...overrides,
  };
}

function child(
  overrides: Partial<ChildSummary> & {
    conversation: string;
    parentTerminalId: string;
  },
): ChildSummary {
  return {
    id: "child",
    createdAt: 1,
    parentCwd: "/repo",
    teamId: "team",
    title: "Task",
    state: "running",
    ...overrides,
  };
}

test("teamChildが欠落した子Terminalが混ざっても親Terminalの対応を上書きしない", () => {
  const parent = terminal({
    id: "parent",
    teamConversation: "conversation",
    teamConversationStartedAt: 100,
  });
  const missingIdentity = terminal({
    id: "child-terminal",
    teamConversation: "conversation",
  });
  const [resolved] = resolveChildParents(
    [child({ conversation: "conversation", parentTerminalId: "parent" })],
    [parent, missingIdentity],
  );
  assert.equal(resolved.parentTerminalId, "parent");
});

test("親セッション引き継ぎ後は新しい親Terminalへ切り替わる", () => {
  const previousParent = terminal({
    id: "old-parent",
    teamConversation: "conversation",
    teamPreviousParent: true,
  });
  const newParent = terminal({
    id: "new-parent",
    teamConversation: "conversation",
    teamConversationStartedAt: 100,
  });
  const [resolved] = resolveChildParents(
    [child({ conversation: "conversation", parentTerminalId: "old-parent" })],
    [previousParent, newParent],
  );
  assert.equal(resolved.parentTerminalId, "new-parent");
});

test("引き継ぎ前Hostでは子のparentTerminalIdを維持する", () => {
  const parent = terminal({
    id: "parent",
    teamConversation: "conversation",
  });
  const childWithoutIdentity = terminal({
    id: "child-terminal",
    teamConversation: "conversation",
  });
  const [resolved] = resolveChildParents(
    [child({ conversation: "conversation", parentTerminalId: "parent" })],
    [parent, childWithoutIdentity],
  );
  assert.equal(resolved.parentTerminalId, "parent");
});
