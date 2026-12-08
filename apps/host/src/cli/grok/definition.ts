import type { CliCode } from "../definitions.ts";
import { models } from "./models.ts";

export const code: CliCode = {
  id: "grok",
  worktreeContext: "rules",
  modelCatalog: models,
};
