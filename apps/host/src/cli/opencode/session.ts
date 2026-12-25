import type { CliSession } from "@iori/protocol";
import type { CliDefinition } from "../definition-builder.ts";
import { object } from "../hooks.ts";
import { shellCommand } from "../shell-command.ts";
import { runInShell } from "../shell-process.ts";
import { startupArgumentsSet } from "../team-startup-arguments.ts";
import { isV2 } from "./models.ts";

export function splitOpenCodeModel(
  model: string,
): { providerID: string; id: string } | undefined {
  const slash = model.indexOf("/");
  if (slash < 0) return undefined;
  const providerID = model.slice(0, slash).trim();
  const id = model.slice(slash + 1).trim();
  return providerID && id ? { providerID, id } : undefined;
}

export function parseCreatedSession(output: string): CliSession | undefined {
  try {
    const id = object(object(JSON.parse(output)).data).id;
    if (typeof id === "string" && id && !/[\s\p{Cc}]/u.test(id)) return { id };
  } catch {
    // An unexpected response must not prevent opening the CLI.
  }
  return undefined;
}

export const prepareSession: NonNullable<
  CliDefinition["prepareSession"]
> = async ({
  shell,
  command,
  commandLine,
  cwd,
  version,
  candidate,
  savedArguments,
  env,
  signal,
}) => {
  if (
    !isV2(version) ||
    !candidate.model?.trim() ||
    !candidate.effort?.trim() ||
    startupArgumentsSet(savedArguments, shell, { names: ["--session", "-s"] })
  )
    return undefined;
  const model = splitOpenCodeModel(candidate.model);
  if (!model) return undefined;
  try {
    const script = await shellCommand(
      command,
      [
        "api",
        "session.create",
        "--standalone",
        "--data",
        JSON.stringify({ model: { ...model, variant: candidate.effort } }),
      ],
      shell,
      { commandLine },
    );
    const { code, output } = await runInShell(
      shell,
      script,
      signal,
      undefined,
      true,
      env,
      cwd,
    );
    if (code === 0) return parseCreatedSession(output);
  } catch {
    // The launch environment still carries the model and effort.
  }
  return undefined;
};
