import { applyOscTitle, cliTitle } from "../cli/title.ts";
import { parseFileUriPath } from "./daemon/osc7-file-uri.ts";
import type { OscEvent } from "./daemon/parser-events.ts";

export interface TerminalMetadataOptions {
  cli?: { id: string; name: string };
  shellLabel?: string;
  command?: string;
  windows?: boolean;
  ignoreTitle?: boolean;
}

/** Interpret the same OSC metadata during output, reconnect and daemon replacement. */
export function applyTerminalMetadata(
  record: { cwd: string; title: string },
  events: OscEvent[],
  fallback: string,
  options?: TerminalMetadataOptions,
): boolean {
  let cwdReported = false;
  for (const event of events) {
    if (event.number === 7) {
      const cwd = parseFileUriPath(event.data);
      if (cwd !== null) {
        record.cwd = cwd;
        cwdReported = true;
      }
    } else if (event.number === 0 || event.number === 2) {
      if (options?.ignoreTitle) continue;
      const windows = options?.windows ?? process.platform === "win32";
      if (!options?.cli) {
        record.title = cliTitle(event.data, fallback, windows);
        continue;
      }
      record.title = applyOscTitle(record.title, event.data, {
        fallback,
        genericNames: [options.cli.name, options.cli.id, options.shellLabel],
        cwd: record.cwd,
        command: options.command,
        windows,
      });
    }
  }
  return cwdReported;
}
