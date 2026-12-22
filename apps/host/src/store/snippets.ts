import { randomUUID } from "node:crypto";
import type {
  Response,
  Snippet,
  SnippetParams,
  SnippetSaveResult,
} from "@iori/protocol";
import {
  type Connection,
  type StoreContext,
  failure,
  succeeded,
} from "./connection.ts";

function parseStoredSnippet(json: string): Snippet {
  const snippet: Snippet = JSON.parse(json);
  return {
    ...snippet,
    version: snippet.version ?? 1,
    placeholders: snippet.placeholders ?? true,
  };
}

export function createSnippetsRepository({
  database,
  transaction,
  readOperation,
  saveOperation,
}: Connection) {
  function snippets(): Snippet[] {
    return database
      .prepare("SELECT value_json FROM snippets ORDER BY rowid")
      .all()
      .map((row) => parseStoredSnippet(String(row.value_json)));
  }

  function saveSnippet(
    context: StoreContext,
    { id, baseVersion, definition }: SnippetParams["snippet.save"],
  ): Response<SnippetSaveResult> {
    function saved(snippet: Snippet) {
      // Keep the body out of the operation log, even after edits or deletion.
      saveOperation(
        context,
        succeeded({ snippetId: snippet.id, version: snippet.version }),
      );
      return succeeded({ snippet });
    }

    return transaction(() => {
      const previous = readOperation<{ snippetId: string; version: number }>(
        context.clientPublicKey,
        context.operationId,
      );
      if (previous !== undefined) {
        const row = database
          .prepare("SELECT value_json FROM snippets WHERE id = ?")
          .get(previous.snippetId ?? null);
        return row
          ? succeeded({ snippet: parseStoredSnippet(String(row.value_json)) })
          : failure("invalid_request");
      }

      const items = snippets();
      const name = definition.name.trim();
      const placeholders = definition.placeholders ?? true;
      const existing = items.find((item) => item.id === id);
      if (id !== undefined && !existing)
        return succeeded({ conflict: "deleted" });
      if (
        existing &&
        baseVersion !== undefined &&
        existing.version !== baseVersion
      ) {
        if (
          existing.name === name &&
          existing.body === definition.body &&
          existing.placeholders === placeholders
        )
          return saved(existing);
        return succeeded({ conflict: "changed", current: existing });
      }
      if (items.some((item) => item.id !== id && item.name.trim() === name))
        return failure("already_exists");

      const snippet: Snippet = {
        id: id ?? randomUUID(),
        name,
        body: definition.body,
        placeholders,
        version: (existing?.version ?? 0) + 1,
        updatedAt: Date.now(),
      };
      database
        .prepare(
          "INSERT INTO snippets (id, value_json) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value_json = excluded.value_json",
        )
        .run(snippet.id, JSON.stringify(snippet));
      return saved(snippet);
    });
  }

  function deleteSnippet(id: string): boolean {
    return (
      database.prepare("DELETE FROM snippets WHERE id = ?").run(id).changes > 0
    );
  }

  return { snippets, saveSnippet, deleteSnippet };
}
