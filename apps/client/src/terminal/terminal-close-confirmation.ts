import type { TerminalClosedResult } from "@iori/protocol";

export type CloseConfirmation = TerminalClosedResult & { revision: number };

export function closeConfirmation(
  result: TerminalClosedResult,
  previous?: CloseConfirmation,
): CloseConfirmation | undefined {
  if (!result.confirmationRequired) return;
  return { ...result, revision: previous ? previous.revision + 1 : 0 };
}

export function closeParams(terminalId: string, previous?: CloseConfirmation) {
  if (!previous) return { terminalId };
  return {
    terminalId,
    confirm: true,
    confirmedIds: [
      ...(previous.command ? [terminalId] : []),
      ...(previous.workingChildren ?? []).map((child) => child.id),
    ],
  };
}
