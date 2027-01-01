import { sessionTokens } from "./session-tokens.ts";
import { listPiSessions, readPiSessionTitle } from "./sessions.ts";
import { models } from "./models.ts";
// Launch/detection definition derived from Orca tui-agent-config.ts.
// Copyright (c) 2026 Lovecast Inc.; MIT license: ../ORCA-LICENSE.txt.
// Official icon provenance: apps/client/third-party/cli-icons/README.md.
import type { CliCode } from "../definitions.ts";
import { hooks } from "./hooks.ts";
// Session extraction and resume argv adapted from Orca agent-session-resume.ts
// and agent-resume-argv.ts; MIT license: ../ORCA-LICENSE.txt.
// The name, command and launch arguments are in definition.json. Pi resumes
// by session file, which a definition's resume cannot name.
export const code: CliCode = {
  id: "pi",
  officialTeamNotify: () => "poll",
  worktreeContext: { hook: "plugin" },
  waitForBracketedPaste: true,
  modelCatalog: models,
  listSessions: listPiSessions,
  sessionTitle: ({ session, cwd }) => readPiSessionTitle(session, cwd),
  sessionTokens,
  observedModel: (payload) =>
    typeof payload.model === "string" ? payload.model : undefined,
  teamArguments: ({ candidate: c, trustWorkspace }, file) => [
    ...(trustWorkspace ? ["--approve"] : []),
    ...file.model,
    ...file.effort,
    ...file.serviceTier,
    ...file.options,
    ...(c.tools.length ? ["--tools", c.tools.join(",")] : []),
    ...file.instructionFile,
    ...file.prompt,
  ],
  session: (payload) =>
    typeof payload.session_id === "string" && payload.session_id.trim()
      ? {
          id: payload.session_id,
          ...(typeof payload.session_file === "string"
            ? { file: payload.session_file }
            : {}),
        }
      : undefined,
  resumeArguments: (session) =>
    session.file ? ["--session", session.file] : undefined,
  hooks,
};
