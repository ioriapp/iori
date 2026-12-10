import { realpath } from "node:fs/promises";
import type {
  CliSessionListContext,
  RawCliExternalSession,
} from "../definition-builder.ts";
import { modelDialogue } from "../models.ts";
import {
  codexHomeDirectory,
  withCodexAppServerLock,
} from "./app-server-lock.ts";

function session(value: unknown): RawCliExternalSession[] {
  if (!value || typeof value !== "object") return [];
  const thread = value as Record<string, unknown>;
  if (
    thread.ephemeral === true ||
    thread.parentThreadId != null ||
    typeof thread.id !== "string" ||
    typeof thread.cwd !== "string" ||
    typeof thread.updatedAt !== "number" ||
    !Number.isFinite(thread.updatedAt)
  )
    return [];
  const git = thread.gitInfo as { branch?: unknown } | null;
  return [
    {
      sessionId: thread.id,
      cwd: thread.cwd,
      title:
        (typeof thread.name === "string" && thread.name.trim()) ||
        (typeof thread.preview === "string" && thread.preview.trim()) ||
        undefined,
      branch: typeof git?.branch === "string" ? git.branch : undefined,
      updatedAt: thread.updatedAt * 1000,
    },
  ];
}

export async function listCodexSessions({
  shell,
  command,
  cwd,
  limit,
  signal = new AbortController().signal,
}: CliSessionListContext): Promise<RawCliExternalSession[]> {
  const directories = cwd && [
    ...new Set([await realpath(cwd).catch(() => cwd), cwd]),
  ];
  let sessions: RawCliExternalSession[] | undefined;
  await withCodexAppServerLock(codexHomeDirectory(), signal, () =>
    modelDialogue(
      shell,
      command + " app-server",
      signal,
      {
        id: 1,
        method: "initialize",
        params: { clientInfo: { name: "iori", version: "1" } },
      },
      (message, send, end) => {
        if (message.error) {
          end();
          return;
        }
        if (message.id === 1) {
          send({ method: "initialized", params: {} });
          send({
            id: 2,
            method: "thread/list",
            params: {
              limit,
              sortKey: "updated_at",
              sortDirection: "desc",
              archived: false,
              modelProviders: [],
              ...(directories ? { cwd: directories } : {}),
            },
          });
        } else if (message.id === 2) {
          const result = message.result as { data?: unknown } | null;
          if (Array.isArray(result?.data))
            sessions = result.data.flatMap(session);
          end();
        }
      },
      true,
    ),
  );
  if (!sessions) throw new Error("thread/list failed");
  return sessions;
}
