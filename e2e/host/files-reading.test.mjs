import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { linkGit } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";

async function folder(dataRoot) {
  const root = join(dataRoot, "reading");
  await mkdir(root);
  return root;
}

test("Terminalの相対パスと絶対パスを解決し、存在しないファイルを区別する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    await mkdir(join(root, "src"));
    const path = join(root, "src", "sample.ts");
    await writeFile(path, "first\nsecond\n");
    const { results } = await client.request("files.resolve", {
      root,
      paths: ["src/sample.ts", path, "src/missing.ts"],
    });
    assert.deepEqual(
      results.map((result) => result.found),
      [true, true, false],
    );
    for (const result of results.slice(0, 2)) {
      assert.equal(result.absolutePath, path);
      const lines = await client.request("files.lineRange", {
        root: result.root,
        path: result.path,
        startLine: 2,
        lineCount: 1,
        byteLimit: 4096,
      });
      assert.equal(lines.lines[0].text, "second");
    }
  }));

test("ローカルのfile URIを解決し、リモートのfile URIとUNCパスを拒否する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    const path = join(dataRoot, "sample file.txt");
    await writeFile(path, "Local file\n");
    const { results } = await client.request("files.resolve", {
      root,
      paths: [
        pathToFileURL(path).href,
        "file://attacker/share/a.txt",
        "//attacker/share/a.txt",
      ],
    });
    assert.deepEqual(
      results.map(({ found }) => found),
      [true, false, false],
    );
    assert.equal(results[0].absolutePath, path);
    assert.deepEqual(
      results.slice(1).map(({ absolutePath }) => absolutePath),
      ["", ""],
    );
  }));

test("フォルダー一覧と本文をClientの通信から読める", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    await mkdir(join(root, "inside"));
    await writeFile(join(root, "sample.txt"), "一行目\n二行目\n");
    const listing = await client.request("files.list", {
      root,
      path: "",
      start: 0,
      count: 20,
    });
    assert.deepEqual(
      listing.entries.map(({ name, kind }) => [name, kind]),
      [
        ["inside", "directory"],
        ["sample.txt", "file"],
      ],
    );
    const result = await client.request("files.lineRange", {
      root,
      path: "sample.txt",
      startLine: 1,
      lineCount: 10,
      byteLimit: 4096,
    });
    assert.deepEqual(
      result.lines.map(({ text }) => text),
      ["一行目", "二行目"],
    );
  }));

test("ファイルのプロパティでサイズ・日時・権限とテキストの形式を取得できる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    const properties = (path) =>
      client.request("files.properties", { root, path });
    const path = "sample.ts";
    const full = join(root, path);
    const source = "// 日本語\nexport {};\n";
    await writeFile(full, source);
    if (process.platform !== "win32") await chmod(full, 0o555);
    const info = await properties(path);
    const actual = await stat(full);
    assert.equal(info.name, path);
    assert.equal(info.path, path);
    assert.equal(info.absolutePath, full);
    assert.equal(info.kind, "file");
    assert.equal(info.fileKind, "text");
    assert.equal(info.sizeBytes, Buffer.byteLength(source));
    assert.equal(info.modifiedAtMs, actual.mtimeMs);
    assert.equal(
      info.createdAtMs,
      actual.birthtimeMs > 0 ? Math.round(actual.birthtimeMs) : undefined,
    );
    assert.deepEqual(
      info.permissions,
      process.platform === "win32"
        ? undefined
        : {
            mode: "r-xr-xr-x",
            octal: "555",
            executable: true,
            readonly: true,
          },
    );
    assert.deepEqual(info.text, {
      lineCount: 2,
      encoding: "UTF-8",
      eol: "LF",
      language: "typescript",
    });

    await writeFile(join(root, "note.md"), "\uFEFF# heading\r\nbody");
    const markdown = await properties("note.md");
    assert.equal(markdown.fileKind, "markdown");
    assert.deepEqual(markdown.text, {
      lineCount: 2,
      encoding: "UTF-8 with BOM",
      eol: "CRLF",
      language: "markdown",
    });

    await writeFile(join(root, "empty"), "");
    assert.deepEqual((await properties("empty")).text, {
      lineCount: 0,
      encoding: "UTF-8",
    });
    await writeFile(
      join(root, "script"),
      Buffer.concat([Buffer.from("#!/bin/sh\r\n#\n"), Buffer.from([0xff])]),
    );
    assert.deepEqual((await properties("script")).text, {
      lineCount: 3,
      eol: "Mixed",
      language: "shellscript",
    });

    for (const [name, bytes, fileKind, mimeType] of [
      ["data.bin", Buffer.from([1, 0, 2]), "binary", undefined],
      [
        "sample.png",
        Buffer.from("iVBORw0KGgo=", "base64"),
        "image",
        "image/png",
      ],
    ]) {
      await writeFile(join(root, name), bytes);
      const file = await properties(name);
      assert.equal(file.fileKind, fileKind);
      assert.equal(file.mimeType, mimeType);
      assert.equal(file.sizeBytes, bytes.length);
      assert.equal(file.modifiedAtMs, (await stat(join(root, name))).mtimeMs);
      assert.equal(file.text, undefined);
    }
  }));

test("大容量ファイルのプロパティは行数索引があるときだけ行数を返す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    const path = "large.ts";
    const target = join(root, path);
    const bytes = Buffer.alloc(2 * 1024 * 1024 + 1, "x");
    bytes[512] = 10;
    await writeFile(target, bytes);
    const properties = () => client.request("files.properties", { root, path });
    const first = await properties();
    assert.equal(first.sizeBytes, bytes.length);
    assert.equal(first.modifiedAtMs, (await stat(target)).mtimeMs);
    assert.equal(first.fileKind, "text");
    assert.deepEqual(first.text, { language: "typescript" });
    await client.request("files.info", { root, path });
    assert.deepEqual((await properties()).text, {
      language: "typescript",
      lineCount: 2,
    });
  }));

test("フォルダーとRootのプロパティは直下の項目だけを数える", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    await mkdir(join(root, "src", "nested"), { recursive: true });
    await writeFile(join(root, "README.md"), "");
    await writeFile(join(root, "src", "first.ts"), "");
    await writeFile(join(root, "src", "second.ts"), "");
    await writeFile(join(root, "src", "nested", "third.ts"), "");
    const sessionId = randomUUID();
    const uploadId = randomUUID();
    await client.request("files.put.session", { sessionId });
    await client.request("files.put.begin", {
      sessionId,
      uploadId,
      root,
      path: "pending",
      replace: false,
    });
    for (const [path, files] of [
      ["", 1],
      ["src", 2],
    ]) {
      const properties = await client.request("files.properties", {
        root,
        path,
      });
      assert.equal(properties.kind, "directory");
      assert.equal(properties.path, path);
      assert.equal(properties.absolutePath, join(root, path));
      assert.equal(properties.name, basename(join(root, path)));
      assert.equal(properties.sizeBytes, undefined);
      assert.deepEqual(properties.directChildren, {
        files,
        directories: 1,
        total: files + 1,
      });
    }
    await client.request("files.put.cancel", { sessionId, uploadId });
  }));

test("リンクのプロパティはRoot内の参照先だけを調べる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    const properties = (path) =>
      client.request("files.properties", { root, path });
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "note.md"), "# title\n");
    for (const [name, target, type] of [
      ["notes", "src/note.md", "file"],
      ["folder", "src", "dir"],
    ]) {
      await symlink(target, join(root, name), type);
      const linked = await properties(name);
      const direct = await properties(target);
      assert.deepEqual(linked, {
        ...direct,
        path: name,
        name,
        absolutePath: join(root, name),
        kind: "symlink",
        symlink: {
          target: await readlink(join(root, name)),
          status: "inside_root",
          targetKind: direct.kind,
        },
      });
    }

    await writeFile(join(dataRoot, "outside.txt"), "external file");
    await utimes(join(dataRoot, "outside.txt"), 100, 100);
    for (const [name, target, type, status] of [
      ["missing-link", "missing", "file", "broken"],
      ["outside-file", "../outside.txt", "file", "outside_root"],
      ["outside-dir", "..", "dir", "outside_root"],
    ]) {
      const full = join(root, name);
      await symlink(target, full, type);
      const linked = await properties(name);
      assert.equal(linked.kind, "symlink");
      assert.deepEqual(linked.symlink, {
        target: await readlink(full),
        status,
      });
      assert.equal(linked.modifiedAtMs, (await lstat(full)).mtimeMs);
      for (const key of [
        "sizeBytes",
        "mimeType",
        "fileKind",
        "text",
        "directChildren",
      ])
        assert.equal(linked[key], undefined);
    }
    await assert.rejects(properties("../outside.txt"), /\(invalid_request\)/u);
    await assert.rejects(
      properties("outside-dir/outside.txt"),
      /\(path_outside_root\)/u,
    );
  }));

test("更新日時順の一覧はフォルダーを先に並べ、ページと項目の位置が一致する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    for (const [name, time, directory] of [
      ["a-dir", 100, true],
      ["z-dir", 200, true],
      ["a.txt", 300, false],
      ["b.txt", 400, false],
      ["z.txt", 400, false],
    ]) {
      const full = join(root, name);
      if (directory) await mkdir(full);
      else await writeFile(full, "");
      await utimes(full, time, time);
    }
    await symlink("z-dir", join(root, "dir-link"), "dir");
    await symlink("a.txt", join(root, "file-link"), "file");
    const list = (start, sort) =>
      client.request("files.list", {
        root,
        path: "",
        start,
        count: 3,
        locate: "b.txt",
        sort,
      });
    const first = await list(0, "modified");
    assert.equal(first.total, 7);
    assert.equal(first.located, 3);
    const second = await list(first.located, "modified");
    const last = await list(6, "modified");
    assert.deepEqual(
      [...first.entries, ...second.entries, ...last.entries].map(
        ({ name, modifiedAtMs }) => [name, modifiedAtMs],
      ),
      [
        ["dir-link", 200000],
        ["z-dir", 200000],
        ["a-dir", 100000],
        ["b.txt", 400000],
        ["z.txt", 400000],
        ["a.txt", 300000],
        ["file-link", 300000],
      ],
    );
    const names = await list(0, "name");
    assert.deepEqual(
      names.entries.map(({ name }) => name),
      ["a-dir", "dir-link", "z-dir"],
    );
    assert.deepEqual(names, await list(0, undefined));
  }));

test("一覧とファイル名の絞り込みに.gitなどを出さず、直接指せば読める", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    await symlink(
      execFileSync("which", ["git"], { encoding: "utf8" }).trim(),
      join(dataRoot, "bin", "git"),
    );
    execFileSync("git", ["-C", root, "init", "-q", "-b", "main"]);
    await writeFile(join(root, ".git", "direct.txt"), "git内部\n");
    await writeFile(join(root, ".DS_Store"), "ds\n");
    await mkdir(join(root, "sub"));
    await writeFile(join(root, "sub", "Thumbs.db"), "thumb\n");
    await writeFile(join(root, "sub", "visible.txt"), "見える\n");
    const listing = await client.request("files.list", {
      root,
      path: "",
      start: 0,
      count: 20,
    });
    assert.deepEqual(
      listing.entries.map(({ name }) => name),
      ["sub"],
    );
    const subListing = await client.request("files.list", {
      root,
      path: "sub",
      start: 0,
      count: 20,
    });
    assert.deepEqual(
      subListing.entries.map(({ name }) => name),
      ["visible.txt"],
    );
    for (const query of ["direct", "DS_Store", "Thumbs"]) {
      const found = await client.request("files.find", {
        root,
        query,
        start: 0,
        count: 20,
      });
      assert.deepEqual(found.entries, []);
    }
    const foundVisible = await client.request("files.find", {
      root,
      query: "visible",
      start: 0,
      count: 20,
    });
    assert.deepEqual(
      foundVisible.entries.map(({ path }) => path),
      ["sub/visible.txt"],
    );
    await writeFile(join(root, "another.txt"), "");
    const initial = await client.request("files.find", {
      root,
      query: "",
      start: 0,
      count: 1,
    });
    const next = await client.request("files.find", {
      root,
      query: "",
      start: 1,
      count: 1,
    });
    assert.equal(initial.hasMore, true);
    assert.equal(next.hasMore, false);
    assert.deepEqual(
      [...initial.entries, ...next.entries].map(({ path }) => path).sort(),
      ["another.txt", "sub/visible.txt"],
    );
    const direct = await client.request("files.read", {
      root,
      path: ".git/direct.txt",
      offset: 0,
      length: 128,
    });
    assert.equal(
      Buffer.from(direct.bytesBase64, "base64").toString(),
      "git内部\n",
    );
  }));

test("フォルダーの外へ出るパスと外を指すリンクを読めない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    await writeFile(join(dataRoot, "outside.txt"), "outside");
    await symlink(join(dataRoot, "outside.txt"), join(root, "link.txt"));
    for (const [path, code] of [
      ["../outside.txt", "invalid_request"],
      ["link.txt", "path_outside_root"],
    ]) {
      await assert.rejects(
        client.request("files.read", { root, path, offset: 0, length: 128 }),
        new RegExp(`\\(${code}\\)`, "u"),
      );
    }
  }));

test("転送したファイルは内容を保って保存される", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    const sessionId = randomUUID();
    const uploadId = randomUUID();
    await client.request("files.put.session", { sessionId });
    await client.request("files.put.begin", {
      sessionId,
      uploadId,
      root,
      path: "input.txt",
      replace: false,
    });
    const contents = Buffer.from("転送した内容\n");
    await client.request("files.put.chunk", {
      sessionId,
      uploadId,
      offset: 0,
      data: contents.toString("base64"),
    });
    await client.request("files.put.finish", { sessionId, uploadId });
    assert.deepEqual(await readFile(join(root, "input.txt")), contents);
    const downloaded = await client.request("files.read", {
      root,
      path: "input.txt",
      offset: 0,
      length: 128,
    });
    assert.deepEqual(Buffer.from(downloaded.bytesBase64, "base64"), contents);
  }));

test("転送先がフォルダーの外へ逃げるパスを拒む", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    const sessionId = randomUUID();
    await client.request("files.put.session", { sessionId });
    await symlink(dataRoot, join(root, "outside"));
    for (const path of ["../outside.txt", "outside/outside.txt"]) {
      await assert.rejects(
        client.request("files.put.begin", {
          sessionId,
          uploadId: randomUUID(),
          root,
          path,
          replace: false,
        }),
        /\(path_outside_root\)/u,
      );
    }
  }));

test("転送を取り消すと元のファイルを残す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    await writeFile(join(root, "input.txt"), "元の内容");
    const sessionId = randomUUID();
    const uploadId = randomUUID();
    await client.request("files.put.session", { sessionId });
    await client.request("files.put.begin", {
      sessionId,
      uploadId,
      root,
      path: "input.txt",
      replace: true,
    });
    await client.request("files.put.chunk", {
      sessionId,
      uploadId,
      offset: 0,
      data: Buffer.from("新しい内容").toString("base64"),
    });
    await client.request("files.put.cancel", { sessionId, uploadId });
    assert.equal(await readFile(join(root, "input.txt"), "utf8"), "元の内容");
    assert.deepEqual(await readdir(root), ["input.txt"]);
  }));

test("既存ファイルへの転送は権限を保って置き換える", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    const path = join(root, "input.txt");
    await writeFile(path, "元の内容");
    await chmod(path, 0o640);
    const sessionId = randomUUID();
    const uploadId = randomUUID();
    await client.request("files.put.session", { sessionId });
    await client.request("files.put.begin", {
      sessionId,
      uploadId,
      root,
      path: "input.txt",
      replace: true,
    });
    await client.request("files.put.chunk", {
      sessionId,
      uploadId,
      offset: 0,
      data: Buffer.from("新しい内容").toString("base64"),
    });
    await client.request("files.put.finish", { sessionId, uploadId });
    assert.equal(await readFile(path, "utf8"), "新しい内容");
    assert.equal((await stat(path)).mode & 0o777, 0o640);
  }));

test("同じ大きさの外部変更を監視中のClientへ知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    await writeFile(join(root, "sample.txt"), "変更前\n");
    const watch = await client.readingWatch(root, "files");
    const initial = await watch.waitFor(
      (event) =>
        event.ok === false ||
        (event.type === "reading.changed" && !event.paths),
    );
    assert.equal(initial.type, "reading.changed");
    await writeFile(join(root, "sample.txt"), "変更後\n");
    const changed = await watch.waitFor(
      (event) =>
        event.ok === false ||
        (event.type === "reading.changed" &&
          event.paths?.includes("sample.txt")),
    );
    assert.equal(changed.type, "reading.changed");
    const result = await client.request("files.read", {
      root,
      path: "sample.txt",
      offset: 0,
      length: 128,
    });
    assert.equal(
      Buffer.from(result.bytesBase64, "base64").toString(),
      "変更後\n",
    );
  }));

test("Files の作成・名前の変更・複製・削除が選んだフォルダー内に反映される", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    const created = await client.request("files.create", {
      root,
      path: "src/item.txt",
      kind: "file",
    });
    assert.equal(created.absolutePath, join(root, "src/item.txt"));
    const moved = await client.request("files.rename", {
      root,
      from: created.path,
      to: "note.txt",
    });
    const copy = await client.request("files.duplicate", {
      root,
      path: moved.path,
    });
    assert.equal(copy.path, "note copy.txt");
    await client.request("files.delete", { root, path: moved.path });
    await symlink(dataRoot, join(root, "outside"), "dir");
    await assert.rejects(
      client.request("files.rename", {
        root,
        from: copy.path,
        to: "outside/note.txt",
      }),
      /\(path_outside_root\)/u,
    );
    const list = await client.request("files.list", {
      root,
      path: "",
      start: 0,
      count: 10,
    });
    assert.deepEqual(list.entries.map((entry) => entry.name).sort(), [
      "note copy.txt",
      "outside",
      "src",
    ]);
  }));

test("外部変更との競合を確認して上書きし、保存した行を全文検索で開ける", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = await folder(dataRoot);
    await linkGit(join(dataRoot, "bin"));
    const path = "note.txt";
    const target = join(root, path);
    await writeFile(target, "before");
    const { revision } = await client.request("files.info", { root, path });
    const write = {
      root,
      path,
      expectedRevision: revision,
      contentBase64: Buffer.from("draft\n確定\n").toString("base64"),
    };
    const saved = await client.request("files.write", write);
    await writeFile(target, "external edit");
    write.expectedRevision = saved.revision;
    await assert.rejects(
      client.request("files.write", write),
      /\(file_conflict\)/u,
    );
    assert.equal(await readFile(target, "utf8"), "external edit");
    await client.request("files.write", { ...write, force: true });
    const result = await client.request("files.searchWorkspace", {
      root,
      query: "確定",
      caseSensitive: true,
    });
    assert.deepEqual(result, {
      matches: [
        {
          path,
          absolutePath: target,
          line: 2,
          column: 0,
          length: 2,
          text: "確定",
          previewColumn: 0,
        },
      ],
      truncated: false,
      fileCount: 1,
    });
  }));

test("ワークスペースの除外設定を保存すると一覧・絞り込み・全文検索が更新される", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    await linkGit(join(dataRoot, "bin"));
    const root = await folder(dataRoot);
    await mkdir(join(root, ".codex"));
    await mkdir(join(root, "src"));
    const paths = [".codex/local.ts", "src/model.gen.ts", "src/model.ts"];
    for (const path of paths) await writeFile(join(root, path), "needle\n");

    await client.request("folders.open", { path: root });
    assert.deepEqual(
      await client.request("workspace.files.get", { path: root }),
      {
        workspacePath: root,
        exclude: {},
      },
    );
    const list = (path, locate) =>
      client.request("files.list", { root, path, start: 0, count: 20, locate });
    const find = () =>
      client.request("files.find", { root, query: ".ts", start: 0, count: 20 });
    const search = () =>
      client.request("files.searchWorkspace", {
        root,
        query: "needle",
        caseSensitive: true,
      });

    const before = await list("", ".codex");
    assert.equal(before.total, 2);
    assert.equal(before.entries[before.located].name, ".codex");
    const beforeSrc = await list("src", "model.gen.ts");
    assert.equal(beforeSrc.total, 2);
    assert.equal(beforeSrc.entries[beforeSrc.located].name, "model.gen.ts");
    assert.deepEqual(
      (await find()).entries.map(({ path }) => path).sort(),
      paths,
    );
    assert.deepEqual(
      (await search()).matches.map(({ path }) => path).sort(),
      paths,
    );

    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const watch = await client.readingWatch(root, "files");
    const initial = await watch.waitFor(
      (event) => event.type === "reading.changed" && !event.paths,
    );
    const settings = {
      workspacePath: root,
      exclude: { ".codex": true, "**/*.gen.ts": true },
    };
    assert.deepEqual(
      await client.request("workspace.files.set", {
        path: root,
        exclude: settings.exclude,
      }),
      settings,
    );
    assert.deepEqual(
      await events.waitFor((event) => event.type === "workspace.files.changed"),
      {
        type: "workspace.files.changed",
        workspacePath: root,
        settings,
      },
    );
    const refreshed = await watch.waitFor(
      (event) =>
        watch.values.indexOf(event) > watch.values.indexOf(initial) &&
        event.type === "reading.changed" &&
        !event.paths,
    );
    assert.equal(refreshed.paths, undefined);

    const after = await list("", ".codex");
    assert.equal(after.total, 1);
    assert.equal(after.located, undefined);
    assert.deepEqual(
      after.entries.map(({ name }) => name),
      ["src"],
    );
    const afterSrc = await list("src", "model.gen.ts");
    assert.equal(afterSrc.total, 1);
    assert.equal(afterSrc.located, undefined);
    assert.deepEqual(
      afterSrc.entries.map(({ name }) => name),
      ["model.ts"],
    );
    assert.deepEqual(
      (await find()).entries.map(({ path }) => path),
      ["src/model.ts"],
    );
    assert.deepEqual(
      (await search()).matches.map(({ path }) => path),
      ["src/model.ts"],
    );
    for (const path of paths.slice(0, 2)) {
      const direct = await client.request("files.read", {
        root,
        path,
        offset: 0,
        length: 128,
      });
      assert.equal(
        Buffer.from(direct.bytesBase64, "base64").toString(),
        "needle\n",
      );
    }

    client = await restart();
    assert.deepEqual(
      await client.request("workspace.files.get", { path: root }),
      settings,
    );
  }));

test("リンクされたworktreeとワークスペースで除外設定を共有し既定項目を除外解除できる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    await linkGit(join(dataRoot, "bin"));
    const root = await folder(dataRoot);
    const linked = join(dataRoot, "linked");
    const git = (...args) => execFileSync("git", ["-C", root, ...args]);
    git("init", "-q", "-b", "main");
    await writeFile(join(root, "example.gen.ts"), "needle\n");
    await writeFile(join(root, "example.ts"), "needle\n");
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@localhost",
      "commit",
      "-qm",
      "init",
    );
    git("worktree", "add", "-qb", "linked", linked);
    await client.request("folders.open", { path: root });

    const list = (root, locate) =>
      client.request("files.list", {
        root,
        path: "",
        start: 0,
        count: 20,
        locate,
      });
    assert.equal((await list(root, ".git")).located, undefined);
    assert.equal((await list(linked, ".git")).located, undefined);
    assert.deepEqual(
      await client.request("workspace.files.get", { path: linked }),
      {
        workspacePath: root,
        exclude: {},
      },
    );
    const watch = await client.readingWatch(linked, "files");
    const initial = await watch.waitFor(
      (event) => event.type === "reading.changed" && !event.paths,
    );
    const settings = {
      workspacePath: root,
      exclude: { "**/.git": false, "**/*.gen.ts": true },
    };
    assert.deepEqual(
      await client.request("workspace.files.set", {
        path: root,
        exclude: settings.exclude,
      }),
      settings,
    );
    await watch.waitFor(
      (event) =>
        watch.values.indexOf(event) > watch.values.indexOf(initial) &&
        event.type === "reading.changed" &&
        !event.paths,
    );
    assert.deepEqual(
      await client.request("workspace.files.get", { path: linked }),
      settings,
    );
    for (const path of [root, linked]) {
      const listing = await list(path, ".git");
      assert.equal(listing.entries[listing.located].name, ".git");
      assert.deepEqual(
        listing.entries.map(({ name }) => name),
        [".git", "example.ts"],
      );
      assert.equal(listing.total, 2);
      assert.deepEqual(
        (
          await client.request("files.find", {
            root: path,
            query: "example",
            start: 0,
            count: 20,
          })
        ).entries.map(({ path }) => path),
        ["example.ts"],
      );
      assert.deepEqual(
        (
          await client.request("files.searchWorkspace", {
            root: path,
            query: "needle",
            caseSensitive: true,
          })
        ).matches.map(({ path }) => path),
        ["example.ts"],
      );
    }
    assert.deepEqual(
      await client.request("workspace.files.set", {
        path: linked,
        exclude: {},
      }),
      {
        workspacePath: root,
        exclude: {},
      },
    );
    assert.deepEqual(
      await client.request("workspace.files.get", { path: root }),
      {
        workspacePath: root,
        exclude: {},
      },
    );
    for (const path of [root, linked]) {
      const listing = await list(path, "example.gen.ts");
      assert.equal(listing.entries[listing.located].name, "example.gen.ts");
      assert.deepEqual(
        listing.entries.map(({ name }) => name),
        ["example.gen.ts", "example.ts"],
      );
    }
  }));
