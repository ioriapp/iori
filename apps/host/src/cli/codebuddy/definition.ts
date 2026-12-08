import { sessionContext } from "../worktree-context.ts";
import type { CliCode } from "../definitions.ts";
import { models } from "./models.ts";

export const code: CliCode = {
  id: "codebuddy",
  worktreeContext: {
    hook: sessionContext,
    role: { names: ["--append-system-prompt", "--append-system-prompt-file"] },
  },
  modelCatalog: models,
};
