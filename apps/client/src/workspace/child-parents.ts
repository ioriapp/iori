import type { ChildSummary, TerminalSummary } from "@iori/protocol";

type ParentTerminal = Pick<
  TerminalSummary,
  "id" | "teamConversation" | "teamChild" | "teamConversationStartedAt"
>;

/** Maps a Team conversation to its current parent Terminal. */
export function parentTerminalIds(
  terminals: readonly ParentTerminal[],
): Map<string, string> {
  return new Map(
    terminals.flatMap((terminal) =>
      terminal.teamConversation &&
      !terminal.teamChild &&
      terminal.teamConversationStartedAt !== undefined
        ? [[terminal.teamConversation, terminal.id] as const]
        : [],
    ),
  );
}

/** Assigns each child to the current parent Terminal of its conversation. */
export function resolveChildParents<
  T extends Pick<ChildSummary, "conversation" | "parentTerminalId">,
>(children: readonly T[], terminals: readonly ParentTerminal[]): T[] {
  const parentIds = parentTerminalIds(terminals);
  return children.map((child) => ({
    ...child,
    parentTerminalId:
      parentIds.get(child.conversation) ?? child.parentTerminalId,
  }));
}
