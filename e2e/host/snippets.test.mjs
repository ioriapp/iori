import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { runHostTest } from "../../verification/host/process.mjs";

const definition = { name: "履歴", body: "git log {{target}}" };

async function create(client) {
  const { snippet } = await client.request("snippet.save", { definition });
  return snippet;
}

function edit({ id, version }, body) {
  return { id, baseVersion: version, definition: { ...definition, body } };
}

async function expectChange(client, method, params) {
  // waitFor は購読開始時から読むため、操作ごとに購読を開始する。
  const events = await client.events();
  await events.waitFor((event) => event.type === "snapshot");
  const result = await client.request(method, params);
  assert.deepEqual(
    await events.waitFor((event) => event.type === "snippets.changed"),
    { type: "snippets.changed" },
  );
  const { snippets } = await client.request("snippet.list");
  if (method === "snippet.save") {
    assert.equal(result.snippet.name, params.definition.name);
    assert.equal(result.snippet.body, params.definition.body);
    assert.deepEqual(snippets, [result.snippet]);
    return result.snippet;
  }
  assert.deepEqual(snippets, []);
}

test("スニペットの作成・更新・削除を本文なしで通知し、一覧に反映する", (t) =>
  runHostTest(t, async ({ client, stage }) => {
    stage("作成の通知と一覧を確認する");
    const saved = await expectChange(client, "snippet.save", { definition });
    stage("更新の通知と一覧を確認する");
    const change = edit(saved, "git log --oneline {{target}}");
    const updated = await expectChange(client, "snippet.save", change);
    assert.equal(updated.id, saved.id);
    assert.ok(updated.version > saved.version);
    stage("削除の通知と一覧を確認する");
    await expectChange(client, "snippet.delete", { id: saved.id });
  }));

test("同じ名前のスニペットを作成できず、元の本文が残る", (t) =>
  runHostTest(t, async ({ client }) => {
    const saved = await create(client);
    await assert.rejects(
      client.request("snippet.save", {
        definition: { ...definition, body: "git status" },
      }),
      /\(already_exists\)/u,
    );
    assert.deepEqual((await client.request("snippet.list")).snippets, [saved]);
  }));

test("更新済みのスニペットを古い版から保存すると最新の内容を返し、上書きしない", (t) =>
  runHostTest(t, async ({ client }) => {
    const saved = await create(client);
    const { snippet: current } = await client.request(
      "snippet.save",
      edit(saved, "git log -1"),
    );
    assert.deepEqual(
      await client.request("snippet.save", edit(saved, "git log -2")),
      { conflict: "changed", current },
    );
    assert.deepEqual((await client.request("snippet.list")).snippets, [
      current,
    ]);
  }));

test("削除済みのスニペットを保存すると競合を返し、復元しない", (t) =>
  runHostTest(t, async ({ client }) => {
    const saved = await create(client);
    await client.request("snippet.delete", { id: saved.id });
    assert.deepEqual(
      await client.request("snippet.save", edit(saved, "git log -1")),
      { conflict: "deleted" },
    );
    assert.deepEqual((await client.request("snippet.list")).snippets, []);
  }));

test("同じ操作IDでスニペットの作成を再送しても一度だけ保存する", (t) =>
  runHostTest(t, async ({ client }) => {
    const operationId = randomUUID();
    const save = () =>
      client.request("snippet.save", { definition }, operationId);
    const { snippet } = await save();
    assert.deepEqual(await save(), { snippet });
    assert.deepEqual((await client.request("snippet.list")).snippets, [
      snippet,
    ]);
  }));

test("Hostを再起動しても保存したスニペットを一覧から取得できる", (t) =>
  runHostTest(t, async ({ client, restart }) => {
    const saved = await create(client);
    const restarted = await restart();
    assert.deepEqual((await restarted.request("snippet.list")).snippets, [
      saved,
    ]);
  }));
