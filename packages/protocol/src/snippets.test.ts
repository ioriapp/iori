import assert from "node:assert/strict";
import test from "node:test";
import {
  eventSchema,
  extractSnippetPlaceholders,
  isSnippetMethod,
  isValidSnippetPlaceholderName,
  parseRequest,
  parseSnippetParams,
  ProtocolValidationError,
  renderSnippetBody,
} from "./index.ts";

test("プレースホルダーは有効な名前だけを登場順に一度ずつ抽出する", () => {
  const body = [
    "{{対象}} {{branch-name}} {{file_1}} {{対象}}",
    "${{skip}} ${{ secrets.TOKEN }} {{ user.name }} {{ var }} {{.ID}} {{a.b}}",
  ].join("\n");
  const names = ["対象", "branch-name", "file_1"];
  assert.deepEqual(extractSnippetPlaceholders(body), names);
  assert.deepEqual(extractSnippetPlaceholders(body, false), []);
  for (const name of names) assert.ok(isValidSnippetPlaceholderName(name));
  for (const name of ["", " var ", "user.name", "$key", "(key)"])
    assert.equal(isValidSnippetPlaceholderName(name), false);
});

test("本文の置換は一度だけ行い、値がない箇所と無効な記法を保持する", () => {
  const body =
    "{{対象}} {{other}} {{対象}} {{missing}} {{constructor}} ${{other}} {{ var }}";
  const values = { 対象: "{{other}}", other: "$&" };
  assert.equal(
    renderSnippetBody(body, values),
    "{{other}} $& {{other}} {{missing}} {{constructor}} ${{other}} {{ var }}",
  );
  assert.equal(renderSnippetBody(body, values, false), body);
});

test("スニペットの要求は名前と ID の前後の空白を除き、本文を保持する", () => {
  const request = { kind: "request", operationId: "op" };
  const name = "文".repeat(200);
  const body = "  " + "a".repeat(65533) + "\n";
  const save = {
    id: "id",
    baseVersion: 1,
    definition: { name, body, placeholders: false },
  };
  assert.ok(isSnippetMethod("snippet.save"));
  assert.deepEqual(
    parseRequest({
      ...request,
      method: "snippet.save",
      params: {
        ...save,
        id: " id ",
        definition: { ...save.definition, name: " " + name + " " },
      },
    }),
    { ...request, method: "snippet.save", params: save },
  );
  const list = { ...request, method: "snippet.list", params: {} };
  assert.deepEqual(parseRequest(list), list);
  assert.deepEqual(
    parseRequest({
      ...request,
      method: "snippet.delete",
      params: { id: " id " },
    }),
    { ...request, method: "snippet.delete", params: { id: "id" } },
  );
});

test("空白だけの名前・本文・ID、長さの超過、無効な設定とバージョンを拒否する", () => {
  const definition = { name: "レビュー", body: "確認してください" };
  assert.deepEqual(parseSnippetParams("snippet.save", { definition }), {
    definition,
  });
  for (const invalid of [
    { name: " \t " },
    { name: "a".repeat(201) },
    { body: " \n" },
    { body: "a".repeat(65536) + " " },
    { placeholders: "false" },
  ]) {
    assert.throws(
      () =>
        parseSnippetParams("snippet.save", {
          definition: { ...definition, ...invalid },
        }),
      ProtocolValidationError,
    );
  }
  for (const invalid of [{ id: " " }, { baseVersion: 0 }, { baseVersion: 1.5 }])
    assert.throws(
      () => parseSnippetParams("snippet.save", { definition, ...invalid }),
      ProtocolValidationError,
    );
  assert.throws(
    () => parseSnippetParams("snippet.delete", { id: " " }),
    ProtocolValidationError,
  );
});

test("スニペットの変更通知からは種類だけを読み取る", () => {
  assert.deepEqual(
    eventSchema.parse({ type: "snippets.changed", body: "本文" }),
    {
      type: "snippets.changed",
    },
  );
});
