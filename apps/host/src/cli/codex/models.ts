import type { CliModel, CliServiceTier } from "@iori/protocol";
import type { ModelAdapter } from "../models.ts";
import { modelDialogue, ModelCommandError } from "../models.ts";
import {
  codexHomeDirectory,
  withCodexAppServerLock,
} from "./app-server-lock.ts";

type CodexModel = {
  model: string;
  displayName?: string;
  supportedReasoningEfforts: { reasoningEffort: string }[];
  serviceTiers?: { id?: unknown; name?: unknown; description?: unknown }[];
};

export function codexModel(model: CodexModel): CliModel {
  const tiers = new Map<string, CliServiceTier>();
  if (Array.isArray(model.serviceTiers)) {
    for (const tier of model.serviceTiers) {
      if (
        typeof tier?.id !== "string" ||
        !tier.id.trim() ||
        typeof tier.name !== "string" ||
        !tier.name.trim() ||
        tiers.has(tier.id)
      )
        continue;
      const { id, name, description } = tier;
      tiers.set(id, {
        id,
        name,
        ...(typeof description === "string" && description
          ? { description }
          : {}),
      });
    }
  }
  const serviceTiers = [...tiers.values()];
  if (serviceTiers.length && !tiers.has("default"))
    serviceTiers.unshift({ id: "default", name: "Standard" });
  return {
    name: model.model,
    label: model.displayName,
    efforts: model.supportedReasoningEfforts.map((e) => e.reasoningEffort),
    ...(serviceTiers.length ? { serviceTiers } : {}),
  };
}

export const models: ModelAdapter = async (shell, command, signal) => {
  const found: CliModel[] = [];
  let complete = false;
  const result = await withCodexAppServerLock(
    codexHomeDirectory(),
    signal,
    () =>
      modelDialogue(
        shell,
        command + " app-server",
        signal,
        {
          id: 1,
          method: "initialize",
          params: { clientInfo: { name: "iori", version: "1" } },
        },
        (value, send, end) => {
          if (value.error) {
            end();
            throw new Error("command_failed");
          }
          if (value.id === 1) {
            send({ method: "initialized", params: {} });
            send({ id: 2, method: "model/list", params: {} });
          }
          if (value.id === 2) {
            const result = value.result as {
              data: CodexModel[];
              nextCursor?: string;
            };
            found.push(...result.data.map(codexModel));
            if (result.nextCursor)
              send({
                id: 2,
                method: "model/list",
                params: { cursor: result.nextCursor },
              });
            else {
              complete = true;
              end();
            }
          }
        },
        true,
      ),
  );
  if (!complete) throw new ModelCommandError(result.stderr || result.output);
  return {
    models: found,
    permissions: [
      {
        key: "permission",
        label: "approval_policy",
        options: ["on-request", "never", "untrusted", "on-failure"],
      },
      {
        key: "sandbox",
        label: "sandbox_mode",
        options: ["read-only", "workspace-write", "danger-full-access"],
      },
    ],
  };
};
