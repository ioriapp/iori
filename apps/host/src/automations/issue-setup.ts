import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { HostStore } from "../store.ts";

// Older setups persisted the delivery path in a prompt or argument. Only
// use its UUID filename to find the private original for this execution.
export async function restoreIssueSetups(store: HostStore, root: string) {
  for (const { terminalId, automationId, runId } of store.legacyIssueSetups()) {
    const setup = store.terminalSetup(terminalId)!;
    if (setup.state === "failed")
      store.recordAutomationSetup(runId, { exitCode: setup.exitCode });
    const prompt = store.terminalCli(terminalId)?.runtime?.initialInput;
    const name = /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.md/u.exec(
      prompt || setup.cliCommand || "",
    )?.[0];
    if (!name) continue;
    const instruction = await readFile(
      join(root, "automation-files", automationId, name),
      "utf8",
    ).catch(() => undefined);
    if (instruction !== undefined)
      store.saveTerminalSetup(terminalId, {
        ...setup,
        automation: { runId, instruction },
      });
  }
}
