import type { CliModel, CliModels } from "@iori/protocol";
import type { ModelAdapter } from "../models.ts";
import { modelCommand, plainModels } from "../models.ts";
export const isV2 = (version?: string) =>
  Number(version?.match(/(?:^|\s)v?(\d+)\./u)?.[1]) >= 2;
// The background service answers before its plugins finish loading, so an empty
// snapshot is asked again before falling back to the plain listing.
const V2_MODEL_ATTEMPTS = 5;
const V2_MODEL_RETRY_DELAY = 500;
type RunModelCommand = (
  command: string,
  signal: AbortSignal,
) => Promise<string>;
type RetryWait = (milliseconds: number, signal: AbortSignal) => Promise<void>;
/** Sleeps unless the request is aborted; both paths resolve so the caller can
 * stop at the next check instead of waiting for a timer it no longer needs. */
function retryDelay(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    signal.addEventListener("abort", finish, { once: true });
  });
}
/** Runs the model-list commands for one OpenCode CLI; the runner and the wait
 * are injected so tests exercise the retry and fallback without a shell. */
export async function loadModels(
  command: string,
  run: RunModelCommand,
  wait: RetryWait,
  signal: AbortSignal,
): Promise<Pick<CliModels, "models" | "options">> {
  const version = await run(command + " --version", signal);
  const v2 = isV2(version);
  const options = v2
    ? [
        {
          key: "webSearch",
          label: "Web search",
          values: [{ id: "disabled", label: "Disabled" }],
        },
      ]
    : undefined;
  if (v2) {
    for (let attempt = 1; attempt <= V2_MODEL_ATTEMPTS; attempt += 1) {
      const found = parseV2Models(
        await run(command + " api model.list", signal),
      );
      if (found.length > 0) return { models: found, options };
      if (attempt < V2_MODEL_ATTEMPTS) {
        await wait(V2_MODEL_RETRY_DELAY, signal);
        signal.throwIfAborted();
      }
    }
  }
  // Without variants the plain listing still names every model.
  return {
    ...(options ? { options } : {}),
    models: plainModels(await run(command + " models", signal)).map((name) => ({
      name,
      efforts: [],
    })),
  };
}
export const models: ModelAdapter = async (shell, command, signal) => ({
  ...(await loadModels(
    command,
    (script, abort) => modelCommand(shell, script, abort),
    retryDelay,
    signal,
  )),
  permissions: [
    {
      key: "permission",
      label: "Auto-approve permissions",
      options: ["Auto-approve permissions"],
    },
  ],
});

export function parseV2Models(output: string): CliModel[] {
  const parsed = JSON.parse(output) as {
    data?: Array<{
      id: string;
      providerID: string;
      variants?: Array<{ id: string }>;
    }>;
  } | null;
  const data = parsed?.data;
  if (!Array.isArray(data)) return [];
  return data.map((model) => ({
    name: `${model.providerID}/${model.id}`,
    efforts: Array.isArray(model.variants)
      ? model.variants.map((variant) => variant.id)
      : [],
  }));
}
