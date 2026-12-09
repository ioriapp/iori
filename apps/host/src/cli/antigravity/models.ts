import type { ModelAdapter } from "../models.ts";
import { modelCommand } from "../models.ts";
export function antigravityProbeEnvironment(
  platform = process.platform,
): Record<string, string> | undefined {
  return platform === "win32"
    ? { AGY_CLI_DISABLE_AUTO_UPDATE: "true" }
    : undefined;
}
export const models: ModelAdapter = async (shell, command, signal) => {
  const environment = antigravityProbeEnvironment();
  const [output, help] = await Promise.all([
    modelCommand(shell, command + " models", signal, environment),
    modelCommand(shell, command + " --help", signal, environment),
  ]);
  const efforts =
    help
      .match(/--effort[^\n]*\n?[^\n]*?(low[^\n]*)/u)?.[1]
      ?.match(/\b(?:low|medium|high|xhigh|max)\b/gu) ?? [];
  return {
    models: output.split(/\r?\n/u).flatMap((line) => {
      const match = /^\s*([a-z0-9][a-z0-9._/-]*)\s+\S/u.exec(line);
      return match ? [{ name: match[1]!, efforts }] : [];
    }),
    permissions: [],
  };
};
