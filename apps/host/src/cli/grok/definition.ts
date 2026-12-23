import type { CliCode } from "../definitions.ts";
import { grokSession, hooks } from "./hooks.ts";
import { models } from "./models.ts";
import { listGrokSessions } from "./sessions.ts";
import { matchesGrokCommand } from "./version.ts";
import { monitorUsage } from "./usage.ts";

export const code: CliCode = {
  id: "grok",
  matchesCommand: matchesGrokCommand,
  worktreeContext: "rules",
  modelCatalog: models,
  supportsUsage: true,
  usageMonitor(...args) {
    return monitorUsage(this.commandLine)(...args);
  },
  session: grokSession,
  listSessions: listGrokSessions,
  hooks,
};
