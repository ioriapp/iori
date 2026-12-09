import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { CliModel } from "@iori/protocol";
import type { ModelAdapter } from "../models.ts";
import { modelCommand } from "../models.ts";
import { object } from "../hooks.ts";
import { shellCommand } from "../shell-command.ts";
import { grokHome } from "./hooks.ts";

export function parseGrokModels(output: string): CliModel[] {
  const lines = output.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === "Available models:");
  if (start < 0) return [];
  const found: CliModel[] = [];
  for (const raw of lines.slice(start + 1)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const name = trimmed
      .replace(/^[-*]\s*/u, "")
      .replace(/\s*\(default\)$/u, "")
      .trim();
    if (name) found.push({ name, efforts: [] });
  }
  return found;
}

export async function readCachedModelEfforts(
  cachePath: string,
): Promise<Map<string, string[]>> {
  const efforts = new Map<string, string[]>();
  try {
    const cache = object(JSON.parse(await readFile(cachePath, "utf8")));
    for (const value of Object.values(object(cache.models))) {
      const model = object(value);
      if (
        typeof model.name !== "string" ||
        !Array.isArray(model.parameterDefinitions)
      )
        continue;
      const parameter = model.parameterDefinitions
        .map(object)
        .find((parameter) => parameter.id === "reasoning_effort");
      const values = object(
        object(parameter?.parameterType).enumParameter,
      ).values;
      if (!Array.isArray(values)) continue;
      efforts.set(model.name, [
        ...new Set(
          values
            .map((value) => object(value).value)
            .filter(
              (value): value is string =>
                typeof value === "string" && !!value.trim(),
            ),
        ),
      ]);
    }
  } catch {
    // The cache is optional; model availability comes from the CLI itself.
  }
  return efforts;
}

export const models: ModelAdapter = async (shell, command, signal) => {
  const available = parseGrokModels(
    await modelCommand(
      shell,
      await shellCommand(command, ["models"], shell, { commandLine: true }),
      signal,
    ),
  );
  const efforts = await readCachedModelEfforts(
    join(grokHome(homedir()), "agent-host", "models_cache.json"),
  );
  return {
    models: available.map((model) => ({
      ...model,
      efforts: efforts.get(model.name) ?? [],
    })),
    permissions: [],
  };
};
