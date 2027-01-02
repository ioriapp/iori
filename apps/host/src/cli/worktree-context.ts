import { join } from "node:path";
import { writeFileAtomic } from "../fs/atomic-write.ts";
import type { ManagedTeamArgument } from "./team-startup-arguments.ts";
import type { DefinitionFileHooks } from "./definition-file.ts";

export type ContextHook = Pick<
  NonNullable<DefinitionFileHooks["instruction"]>,
  "event" | "format"
>;

export const sessionContext = {
  event: "SessionStart",
  format: "additional-context",
} as const;

export type WorktreeContext =
  | { hook: ContextHook | "plugin"; role?: "hook" | ManagedTeamArgument }
  | "instructions-file"
  | "rules";

export function portContext(port: number) {
  const range = [port, port + 9].join("-");
  return `Worktree ports: ${range} (IORI_PORT=${port}). Use this range for dev/test servers and share user-facing pages as http://localhost:<port>/ (not file://).`;
}

export function worktreeContextText(
  port: number,
  browserPreviewReady?: boolean,
  separator = "\n",
) {
  return (
    portContext(port) +
    (browserPreviewReady
      ? separator +
        "When a Web Preview tab is shared with you, use `iori preview --help`."
      : "")
  );
}

export async function writeContextFile(directory: string, text: string) {
  const file = join(directory, "iori-worktree-ports.md");
  await writeFileAtomic(file, text);
  return file;
}
