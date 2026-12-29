import type { ChildSummary, HostInfo, TerminalSummary } from "@iori/protocol";
export type AttentionItem = {
  host: HostInfo;
  terminal: TerminalSummary;
  blockedChild?: ChildSummary;
};
