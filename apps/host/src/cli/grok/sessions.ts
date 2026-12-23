import { realpath } from "node:fs/promises";
import type {
  CliSessionListContext,
  RawCliExternalSession,
} from "../definition-builder.ts";
import { object } from "../hooks.ts";
import { modelDialogue } from "../models.ts";

function session(value: unknown): RawCliExternalSession | undefined {
  const { sessionId, cwd, title, updatedAt } = object(value);
  const timestamp =
    typeof updatedAt === "string" ? Date.parse(updatedAt) : updatedAt;
  if (
    typeof sessionId !== "string" ||
    !sessionId ||
    typeof cwd !== "string" ||
    !cwd ||
    typeof timestamp !== "number" ||
    !Number.isFinite(timestamp)
  )
    return;
  return {
    sessionId,
    cwd,
    updatedAt: timestamp,
    ...(typeof title === "string" && title.trim()
      ? { title: title.trim() }
      : {}),
  };
}

export async function listGrokSessions({
  shell,
  command,
  cwd,
  limit,
  signal = new AbortController().signal,
}: CliSessionListContext): Promise<RawCliExternalSession[] | undefined> {
  const resolvedCwd = cwd && (await realpath(cwd).catch(() => cwd));
  const sessions: RawCliExternalSession[] = [];
  const seenCursors = new Set<string>();
  let requestId = 1;
  let outcome: "completed" | "unsupported" | "failed" | undefined;
  await modelDialogue(
    shell,
    command + " agent --no-leader stdio",
    signal,
    {
      jsonrpc: "2.0",
      id: requestId,
      method: "initialize",
      params: {
        protocolVersion: 1,
        clientInfo: { name: "iori", version: "1" },
      },
    },
    (message, send, end) => {
      if (outcome || message?.id !== requestId) return;
      if (message.error) {
        outcome = "failed";
        return end();
      }
      const result = object(message.result);
      let cursor: string | undefined;
      if (requestId === 1) {
        const capabilities = object(result.agentCapabilities);
        const { list } = object(capabilities.sessionCapabilities);
        if (!list || typeof list !== "object" || Array.isArray(list)) {
          outcome = "unsupported";
          return end();
        }
      } else {
        if (!Array.isArray(result.sessions)) {
          outcome = "failed";
          return end();
        }
        for (const item of result.sessions) {
          if (sessions.length >= limit) break;
          const row = session(item);
          if (row) sessions.push(row);
        }
        const { nextCursor } = result;
        if (
          sessions.length >= limit ||
          typeof nextCursor !== "string" ||
          !nextCursor ||
          seenCursors.has(nextCursor)
        ) {
          outcome = "completed";
          return end();
        }
        seenCursors.add(nextCursor);
        cursor = nextCursor;
      }
      send({
        jsonrpc: "2.0",
        id: ++requestId,
        method: "session/list",
        params: {
          ...(resolvedCwd ? { cwd: resolvedCwd } : {}),
          ...(cursor ? { cursor } : {}),
        },
      });
    },
    true,
  );
  if (outcome === "unsupported") return undefined;
  if (outcome !== "completed") throw new Error("session/list failed");
  return sessions;
}
