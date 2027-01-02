import { writeAgentsFile } from "../team-rules.ts";
import type { CliCode } from "../definition-builder.ts";

export const code: CliCode = {
  id: "vibe",
  teamRules: { write: writeAgentsFile },
  teamArguments: (launch, file) => [
    ...(launch.trustWorkspace ? ["--trust"] : []),
    ...file.model,
    ...file.effort,
    ...file.serviceTier,
    ...file.options,
    ...file.permission,
    ...file.directories,
    ...file.instructionFile,
    ...file.prompt,
  ],
};
