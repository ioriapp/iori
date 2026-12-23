import { worktreeSetup } from "../worktree-creation.ts";
import { closeAllTerminals, closeTerminal } from "../terminal/close-all.ts";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  MAX_TERMINAL_SNAPSHOT_LINES,
  MAX_TERMINAL_SNAPSHOT_BYTES,
  type Response,
  type RequestParamsByMethod,
  type TerminalFinalScreenResult,
} from "@iori/protocol";
import {
  buildTerminalSnapshotRestoreSequence,
  buildWindowsPtyCompatibilityOptions,
} from "@iori/protocol/terminal-restore";
import { getWindowsPtyCompatibility } from "../terminal/platform.ts";
import { terminalScreen } from "../store/final-screens.ts";
import { failure, succeeded } from "../store/connection.ts";
import { mkdir, rm, writeFile } from "node:fs/promises";
import type { HostServices, MethodRequest, RequestContext } from "./context.ts";
import { sendStreamResponse } from "../host-transport.ts";

// A first instruction from the worktree screen is delivered as a file that
// the CLI reads, as Automations deliver theirs (worktrees.md).
async function withInstruction<T>(
  root: string,
  instruction: string | undefined,
  launch: (file?: string) => Promise<T>,
): Promise<T> {
  if (instruction === undefined) return launch();
  const directory = join(root, "launch-instructions");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, `${randomUUID()}.md`);
  await writeFile(file, instruction, { mode: 0o600 });
  try {
    return await launch(file);
  } finally {
    // The CLI reads the copy delivered to its session; this one is done.
    await rm(file, { force: true });
  }
}

export async function finalScreen(
  store: HostServices["store"],
  {
    terminalId,
    snapshotMaxLines = MAX_TERMINAL_SNAPSHOT_LINES,
    snapshotMaxBytes = MAX_TERMINAL_SNAPSHOT_BYTES,
  }: RequestParamsByMethod["terminal.finalScreen"],
): Promise<Response<TerminalFinalScreenResult>> {
  let saved = store.getFinalScreen(terminalId);
  if (!saved) {
    const record = store.terminalSummary(terminalId);
    if (record && record.state !== "running")
      saved = terminalScreen(store, terminalId);
  }
  if (!saved) return failure("invalid_request");
  const { title, cliId, cliName, snapshot } = saved;
  const windowsPty = getWindowsPtyCompatibility();
  const metadata = { terminalId, title, cliId, cliName, windowsPty };
  const result = { ...metadata, ...snapshot };
  const fits = (screen: TerminalFinalScreenResult) =>
    Buffer.byteLength(JSON.stringify(succeeded(screen))) <=
    Math.min(MAX_TERMINAL_SNAPSHOT_BYTES, snapshotMaxBytes);
  if (snapshotMaxLines >= MAX_TERMINAL_SNAPSHOT_LINES && fits(result))
    return succeeded(result);

  // Re-serialize whole xterm rows, including wraps, styles and link offsets.
  // No daemon session, PTY or working directory is needed.
  const { HeadlessEmulator } =
    await import("../terminal/daemon/headless-emulator.ts");
  const emulator = new HeadlessEmulator({
    cols: snapshot.cols,
    rows: snapshot.rows,
    scrollback: MAX_TERMINAL_SNAPSHOT_LINES,
    ...buildWindowsPtyCompatibilityOptions(windowsPty),
  });
  try {
    await emulator.write(buildTerminalSnapshotRestoreSequence(snapshot));
    emulator.setRestoredOscLinks(snapshot.oscLinks);
    let limit = Math.min(snapshotMaxLines, MAX_TERMINAL_SNAPSHOT_LINES);
    for (;;) {
      const { scrollbackLines, ...content } = emulator.getSnapshot({
        scrollbackRows: limit,
      });
      if (scrollbackLines <= limit && fits(result)) return succeeded(result);
      const bounded = { ...metadata, ...content, truncated: true };
      if (fits(bounded)) return succeeded(bounded);
      if (!limit || !scrollbackLines) return failure("read_failed");
      limit = Math.floor(Math.min(limit, scrollbackLines) / 2);
    }
  } finally {
    emulator.dispose();
  }
}

export async function handleTerminal(
  host: HostServices,
  context: RequestContext,
  request: MethodRequest<
    `terminal.${string}` | "cli.launch" | "cli.resume" | "team.launch"
  >,
): Promise<void> {
  const { store } = host;
  const { operation, stream } = context;
  let response: Response<unknown>;
  switch (request.method) {
    case "team.launch": {
      const { teamId, cwd, setupWorktree, instruction } = request.params;
      const setup = setupWorktree ? await worktreeSetup(cwd, store) : undefined;
      response = await withInstruction(host.root, instruction, (file) =>
        host.teamManager.launch(operation, teamId, cwd, setup, file),
      );
      break;
    }
    case "cli.launch": {
      const { cliId, cwd, setupWorktree, instruction, sessionId } =
        request.params;
      if (sessionId) {
        response = await host.terminalManager.launchExternalSession(
          operation,
          cliId,
          sessionId,
          cwd,
          setupWorktree ? () => worktreeSetup(cwd, store) : undefined,
        );
        break;
      }
      const setup = setupWorktree ? await worktreeSetup(cwd, store) : undefined;
      response = await withInstruction(host.root, instruction, (file) =>
        host.terminalManager.createTerminal(
          operation,
          cwd,
          undefined,
          cliId,
          undefined,
          setup,
          file
            ? {
                // The user's own launch of this CLI: no model, effort or
                // permission of a team's candidate is added.
                candidate: {
                  id: cliId,
                  cli: cliId,
                  model: "",
                  tools: [],
                  minimum: "",
                },
                instructionFile: file,
              }
            : undefined,
        ),
      );
      break;
    }
    case "terminal.list":
      response = host.terminalManager.publicList();
      break;
    case "terminal.finalScreen":
      response = await finalScreen(store, request.params);
      break;
    case "terminal.notifications.send":
      response = {
        ok: true,
        result: await host.terminalManager.sendNotifications(
          request.params.terminalId,
        ),
      };
      break;
    case "terminal.seen":
      response = {
        ok: true,
        result: await host.terminalManager.markSeen(request.params.terminalId),
      };
      break;
    case "terminal.create":
      response = await host.terminalManager.createTerminal(
        operation,
        request.params.cwd,
        request.params.shell,
      );
      break;
    case "terminal.setup":
      response = await host.terminalManager.resolveSetup(
        operation,
        request.params.terminalId,
        request.params.action,
      );
      break;
    case "cli.resume":
      response = await host.terminalManager.resumeCli(
        operation,
        request.params.terminalId,
      );
      break;
    case "terminal.image.write":
      response = await host.terminalManager.writeImage(request.params);
      break;
    case "terminal.approval.respond":
      response = {
        ok: true,
        result: await host.terminalManager.respondApproval(
          request.params.terminalId,
          request.params.approvalId,
          request.params.decision,
        ),
      };
      break;
    case "terminal.close":
      response = await closeTerminal(host, operation, request.params);
      break;
    case "terminal.closeAll":
      response = await closeAllTerminals(host, operation, request.params);
      break;
    case "terminal.defaultShell.set":
      response = await host.terminalManager.setDefaultShell(
        operation,
        request.params.shell,
      );
      break;
    default:
      return request satisfies never;
  }
  await sendStreamResponse(stream, response);
}
