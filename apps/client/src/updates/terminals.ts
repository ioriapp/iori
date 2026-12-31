import type { TerminalSummary } from "@iori/protocol";
export const maintenanceTerminals: {
  current: Record<string, { terminals: TerminalSummary[] }>;
} = { current: {} };
