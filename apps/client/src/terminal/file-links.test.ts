import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseFileUri,
  pathCandidates,
  terminalUrlKind,
  terminalUrlRegex,
} from "./file-links.ts";

test("file URI links decode Host paths without using the URI authority", () => {
  for (const [uri, path] of [
    ["file:///tmp/report.md", "/tmp/report.md"],
    ["file://localhost/tmp/report.md", "/tmp/report.md"],
    ["file://example-host/tmp/report.md", "/tmp/report.md"],
    ["file:///tmp/%E8%A8%AD%E8%A8%88%20notes.md", "/tmp/設計 notes.md"],
    ["file:///C:/Users/a.md", "C:/Users/a.md"],
    ["file:///C%3A/Users/a.md", "C:/Users/a.md"],
  ] as const) {
    assert.deepEqual(parseFileUri(uri), { path }, uri);
  }
});

test("file URI links preserve line ranges and the starting column", () => {
  const path = "/tmp/report.md";
  for (const [suffix, position] of [
    ["#L10", { line: 10 }],
    ["#L10-L20", { line: 10, endLine: 20 }],
    ["#L10C5", { line: 10, column: 5 }],
    ["#l10c5-l20c15", { line: 10, column: 5, endLine: 20 }],
    ["#10", { line: 10 }],
    ["#10:5", { line: 10, column: 5 }],
    ["#10-20", { line: 10, endLine: 20 }],
    ["#10:5-20:8", { line: 10, column: 5, endLine: 20 }],
    [":12", { line: 12 }],
    [":12:4", { line: 12, column: 4 }],
    [":12:4#L0", { line: 12, column: 4 }],
    [":10-20", { line: 10, endLine: 20 }],
    [":10:5-20:8", { line: 10, column: 5, endLine: 20 }],
    ["#L20-L10", { line: 20 }],
    ["#10-9007199254740992", { line: 10 }],
  ] as const) {
    assert.deepEqual(
      parseFileUri(`file://${path}${suffix}`),
      { path, ...position },
      suffix,
    );
  }
});

test("terminal line ranges keep punctuation outside the link and ignore invalid ends", () => {
  for (const [text, link, position] of [
    ["notes.md:10-20。", "notes.md:10-20", { line: 10, endLine: 20 }],
    ["「notes.md:10-20」", "notes.md:10-20", { line: 10, endLine: 20 }],
    [
      "sample.ts:10:5-20:8",
      "sample.ts:10:5-20:8",
      { line: 10, column: 5, endLine: 20 },
    ],
    ["notes.md:20-10", "notes.md:20-10", { line: 20 }],
    [
      "notes.md:10-9007199254740992",
      "notes.md:10-9007199254740992",
      { line: 10 },
    ],
  ] as const) {
    const path = link.split(":")[0];
    const candidate = pathCandidates(text).find((item) => item.path === path);
    assert.deepEqual(candidate, {
      text: link,
      path,
      start: text.indexOf(link),
      end: text.indexOf(link) + link.length,
      ...position,
    });
  }
});

test("file URI links reject other schemes and invalid paths", () => {
  for (const uri of [
    "https://example.com",
    "javascript:alert(1)",
    "file:///tmp/%ZZ.md",
    "file:///tmp/%00.md",
    "file:///",
    "file:///.",
    "file:///..",
    "file:////server/share/notes.md",
    "file:///%5Cserver/share/notes.md",
    "file:///%2Fserver/share/notes.md",
  ]) {
    assert.equal(parseFileUri(uri), undefined, uri);
  }
});

test("Japanese punctuation separates terminal paths and URLs from prose", () => {
  const path =
    "/root/projects/iori/.local/design-drafts/374-daemon-only-emulator.md";
  for (const [before, after] of [
    ["- 全文: #374 のコメントと ", "。"],
    ["参照 ", "、"],
    ["（", "）"],
    ["「", "」"],
    ["『", "』"],
    ["【", "】"],
    ["“", "”"],
  ]) {
    const text = `${before}${path}${after}`;
    const candidate = pathCandidates(text).find((item) => item.path === path);
    assert.ok(candidate, text);
    assert.equal(text.slice(candidate.start, candidate.end), path);
    const url = "https://example.com/file";
    assert.equal(`${before}${url}${after}`.match(terminalUrlRegex)?.[0], url);
  }
  const candidates = pathCandidates(`${path}:12:4。`);
  assert.deepEqual(
    candidates.map(({ path, line, column }) => ({ path, line, column })),
    [
      { path: `${path}:12:4。`, line: undefined, column: undefined },
      { path, line: 12, column: 4 },
    ],
  );
  assert.deepEqual(
    pathCandidates(`"${path}。"`).map((item) => item.path),
    [`${path}。`],
  );
});

test("path candidates retain terminal string offsets and compiler line/column suffixes", () => {
  const text =
    '参照: src/日本語.ts:12:4 (/tmp/report.txt:2), ~/notes.md and "C:\\My Project\\src.ts:30:5" https://example.com/a.ts';
  const candidates = pathCandidates(text);
  const files = candidates.filter((item) => /[/.\\]/u.test(item.path));
  assert.deepEqual(
    files.map(({ path, line, column }) => ({ path, line, column })),
    [
      { path: "src/日本語.ts", line: 12, column: 4 },
      { path: "/tmp/report.txt", line: 2, column: undefined },
      { path: "~/notes.md", line: undefined, column: undefined },
      { path: "C:\\My Project\\src.ts", line: 30, column: 5 },
    ],
  );
  for (const candidate of files)
    assert.equal(text.slice(candidate.start, candidate.end), candidate.text);
});

test("relative filenames without directories and parent directories remain candidates for Host resolution", () => {
  const text =
    "README ../shared/config.toml:9 ./Makefile 'notes with spaces.md'";
  assert.deepEqual(
    pathCandidates(text).map((item) => item.path),
    ["README", "../shared/config.toml", "./Makefile", "notes with spaces.md"],
  );
});

test("compiler and rg diagnostics, English prose and Japanese references retain file candidates", () => {
  const text =
    "main.go:12:5: src/app.py:12: src/foo.ts:12: I've read src/a.ts and it's in src/b.ts apps/client/src/x.tsxの123行目 日本語/設計.md";
  const files = pathCandidates(text)
    .filter((item) => item.path.includes("."))
    .map(({ path, line, column }) => ({ path, line, column }));
  assert.deepEqual(files, [
    { path: "main.go", line: 12, column: 5 },
    { path: "src/app.py", line: 12, column: undefined },
    { path: "src/foo.ts", line: 12, column: undefined },
    { path: "src/a.ts", line: undefined, column: undefined },
    { path: "src/b.ts", line: undefined, column: undefined },
    {
      path: "apps/client/src/x.tsxの123行目",
      line: undefined,
      column: undefined,
    },
    { path: "apps/client/src/x.tsx", line: undefined, column: undefined },
    { path: "日本語/設計.md", line: undefined, column: undefined },
  ]);
  for (const candidate of pathCandidates(text))
    assert.equal(text.slice(candidate.start, candidate.end), candidate.text);
});

test("quoted CLI paths after prose, assignment and JSON, plus pipe-separated paths", () => {
  const text =
    "ファイルは`src/foo.ts`を直しました --file='src/a.ts' {\"path\":\"src/b.ts\"} foo.ts|bar.ts I've read it and it's done";
  const files = pathCandidates(text).filter((item) =>
    item.path.endsWith(".ts"),
  );
  assert.deepEqual(
    files.map((item) => item.path),
    ["src/foo.ts", "src/a.ts", "src/b.ts", "foo.ts", "bar.ts"],
  );
  for (const candidate of files)
    assert.equal(text.slice(candidate.start, candidate.end), candidate.text);
});

test("folder paths with trailing slash in Japanese prose are extracted and single slashes are excluded", () => {
  const folder = "/root/projects/synpl/.local/shots/review/";
  for (const text of [
    `撮影したもの（16 枚）は ${folder} にあります。`,
    `撮影したもの（16 枚）は ${folder}にあります。`,
    `撮影したもの（16 枚）は ${folder}。`,
  ]) {
    const candidate = pathCandidates(text).find((item) => item.path === folder);
    assert.ok(candidate, text);
    assert.equal(text.slice(candidate.start, candidate.end), folder);
  }
  assert.deepEqual(pathCandidates("/ \\ . .."), []);
});

test("the whole loopback URL is clickable, including a final IPv6 bracket", () => {
  for (const url of [
    "http://localhost",
    "https://[::1]",
    "http://[::1]:5173",
    "https://127.0.0.1:8080/index",
    "http://0.0.0.0:9000/",
  ]) {
    assert.equal(`open (${url}).`.match(terminalUrlRegex)?.[0], url);
    assert.equal(terminalUrlKind(url, true), "local");
    assert.equal(terminalUrlKind(url, false), "external");
  }
});

test("Web identifies OSC 8 destinations by hostname without treating other links as local", () => {
  assert.equal(
    terminalUrlKind("https://user:pass@LOCALHOST:8443/a?q=x", true),
    "local",
  );
  assert.equal(terminalUrlKind("http://localhost:0", true), "local");
  assert.equal(
    terminalUrlKind("https://localhost:3000@host.test/", true),
    "external",
  );
  assert.equal(
    terminalUrlKind("https://localhost.test/a?next=localhost:3000", true),
    "external",
  );
  assert.equal(terminalUrlKind("file://localhost/tmp/file", true), undefined);
  assert.equal(terminalUrlKind("ftp://localhost", true), undefined);
});

test("Web offers only standalone local host:port tokens after file candidates", () => {
  const tokens = [
    "localhost:3000",
    "127.0.0.1:80",
    "[::1]:5173",
    "0.0.0.0:443",
  ];
  const text = '起動 (localhost:3000) 127.0.0.1:80, "[::1]:5173" 0.0.0.0:443。';
  const ports = pathCandidates(text, true).filter((item) => item.localPort);
  assert.deepEqual(
    ports.map(({ start, end }) => text.slice(start, end)),
    tokens,
  );
  assert.equal(
    pathCandidates(text).some((item) => item.localPort),
    false,
  );
  const paths = [
    "localhost",
    "localhost:0",
    "localhost:65536",
    "localhost:3a",
    "dev.localhost:123",
    "name@localhost:2222",
    "localhost:5173/foo",
    "src/localhost:3000",
    "C:\\log\\127.0.0.1:90",
    "./[::1]:2222",
    '"dir/file localhost:3000"',
    "https://host/test/localhost:8080",
    "https://host/path?q=127.0.0.1:8000",
    "https://host/path?url=(localhost:3000)",
    "file:///src/[::1]:99",
  ];
  for (const path of paths)
    assert.equal(
      pathCandidates(path, true).some((item) => item.localPort),
      false,
      path,
    );
});
