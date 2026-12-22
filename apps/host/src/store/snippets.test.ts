import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { Response, SnippetSaveResult } from "@iori/protocol";
import { HostStore } from "../store.ts";

function operation(operationId: string, clientPublicKey = "pc") {
  return { clientPublicKey, operationId };
}

function saved(response: Response<SnippetSaveResult>) {
  assert.ok(response.ok && "snippet" in response.result);
  return response.result.snippet;
}

test("作成順と本文の空白を保持し、同名での作成と名前変更を拒否する", (t) => {
  const store = new HostStore(":memory:");
  t.after(() => store.close());
  const definition = { name: "  レビュー ", body: "  {{対象}} を確認\n" };
  const first = saved(store.saveSnippet(operation("create"), { definition }));
  assert.deepEqual(first, {
    id: first.id,
    name: "レビュー",
    body: definition.body,
    placeholders: true,
    version: 1,
    updatedAt: first.updatedAt,
  });
  assert.ok(first.id && first.updatedAt > 0);
  const duplicate = { name: "レビュー\t", body: "重複" };
  const rejected = { ok: false, error: { code: "already_exists" } };
  assert.deepEqual(
    store.saveSnippet(operation("duplicate"), { definition: duplicate }),
    rejected,
  );
  const second = saved(
    store.saveSnippet(operation("second"), {
      definition: { name: "調査", body: "調べてください" },
    }),
  );
  assert.deepEqual(
    store.saveSnippet(operation("rename"), {
      id: second.id,
      definition: duplicate,
    }),
    rejected,
  );
  const update = { name: "レビュー", body: "{{変数}}", placeholders: false };
  const edited = saved(
    store.saveSnippet(operation("edit"), {
      id: first.id,
      baseVersion: first.version,
      definition: update,
    }),
  );
  assert.deepEqual(edited, {
    ...first,
    ...update,
    version: 2,
    updatedAt: edited.updatedAt,
  });
  assert.deepEqual(store.snippets(), [edited, second]);
  assert.equal(store.deleteSnippet(first.id), true);
  assert.equal(store.deleteSnippet(first.id), false);
  assert.deepEqual(store.snippets(), [second]);
});

test("他の端末での変更と削除を区別し、同内容ならバージョンを変えずに成功する", (t) => {
  const store = new HostStore(":memory:");
  t.after(() => store.close());
  const definition = { name: "レビュー", body: "変更前" };
  const { id, version: baseVersion } = saved(
    store.saveSnippet(operation("create"), { definition }),
  );
  const original = { id, baseVersion, definition };
  const changed = { name: definition.name, body: "変更後" };
  const current = saved(
    store.saveSnippet(operation("edit"), { ...original, definition: changed }),
  );
  const conflict = { ok: true, result: { conflict: "changed", current } };
  assert.deepEqual(
    store.saveSnippet(operation("edit", "mobile"), original),
    conflict,
  );
  assert.deepEqual(
    store.saveSnippet(operation("toggle"), {
      ...original,
      definition: { ...changed, placeholders: false },
    }),
    conflict,
  );
  assert.deepEqual(
    store.saveSnippet(operation("same"), {
      ...original,
      definition: { name: " レビュー ", body: changed.body },
    }),
    { ok: true, result: { snippet: current } },
  );
  assert.deepEqual(store.snippets(), [current]);
  store.deleteSnippet(id);
  assert.deepEqual(store.saveSnippet(operation("deleted"), original), {
    ok: true,
    result: { conflict: "deleted" },
  });
  assert.deepEqual(store.snippets(), []);
});

test("再送時は最新のスニペットを返し、削除後も操作の記録に本文を残さない", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-snippets-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "host.sqlite");
  const store = new HostStore(path);
  const create = operation("create");
  const params = { definition: { name: "例", body: "初回の本文" } };
  try {
    const first = saved(store.saveSnippet(create, params));
    assert.deepEqual(saved(store.saveSnippet(create, params)), first);
    const edit = operation("edit");
    const update = {
      id: first.id,
      definition: { name: "例", body: "更新後の本文" },
    };
    const edited = saved(store.saveSnippet(edit, update));
    assert.deepEqual(saved(store.saveSnippet(edit, update)), edited);
    assert.deepEqual(saved(store.saveSnippet(create, params)), edited);
    assert.deepEqual(store.snippets(), [edited]);
    store.deleteSnippet(first.id);
    assert.deepEqual(store.saveSnippet(create, params), {
      ok: false,
      error: { code: "invalid_request" },
    });
    assert.deepEqual(store.snippets(), []);
    using database = new DatabaseSync(path);
    const rows = database
      .prepare(
        "SELECT result_json FROM operation_results ORDER BY operation_id",
      )
      .all();
    assert.deepEqual(
      rows.map((row) => JSON.parse(String(row.result_json))),
      [
        { snippetId: first.id, version: 1 },
        { snippetId: first.id, version: 2 },
      ],
    );
  } finally {
    store.close();
  }
});
