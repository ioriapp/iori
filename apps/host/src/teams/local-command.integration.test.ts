import assert from "node:assert/strict";
import { test } from "node:test";
import {
  access,
  chmod,
  chown,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setImmediate as nextTurn } from "node:timers/promises";
import { LocalTeamCommand } from "./local-command.ts";
import type { TeamCommand } from "./commands.ts";

// The browser cannot supply local paths or symlinks to the CLI. Run the actual
// command client with a separate cwd and the real mailbox receiver.
test("--file and --attach accept the working directory via a link but reject escaping paths", async () => {
  const root = await mkdtemp(join(tmpdir(), "iori-command-test-"));
  const cwd = join(root, "work");
  const calls: TeamCommand[] = [];
  const receiver = new LocalTeamCommand(async (_caller, command) => {
    calls.push(command);
    return { ok: true, text: "called" };
  });
  try {
    await mkdir(cwd);
    await mkdir(join(root, "work-other"));
    const outside = join(root, "work-other", "outside.txt");
    await writeFile(outside, "outside body");
    await writeFile(join(cwd, "inside.txt"), "inside body\nsecond line");
    await symlink(outside, join(cwd, "escape.txt"));
    await symlink(cwd, join(root, "work-link"), "dir");
    await receiver.listen(root);
    const route = await receiver.register({
      conversation: "a",
      child: "worker",
    });
    const client = join(
      route.env.IORI_COMMAND_BIN!,
      process.platform === "win32" ? "iori.exe" : "iori",
    );
    const options = { cwd, env: { ...process.env, ...route.env } };
    const run = promisify(execFile);
    for (const path of [outside, "../work-other/outside.txt", "escape.txt"]) {
      await assert.rejects(
        run(client, ["report", "--file", path], options),
        (error: unknown) => {
          assert.ok(error instanceof Error && "stderr" in error);
          assert.equal(
            error.stderr,
            "--file は作業フォルダーの中のファイルだけ読めます。他は --body - で渡してください\n",
          );
          return true;
        },
      );
    }
    assert.equal(calls.length, 0);
    assert.deepEqual(
      await readdir(route.env.IORI_COMMAND_DIRECTORY!),
      process.platform === "win32" ? ["iori.exe"] : [],
    );
    const result = await run(client, ["report", "--file", "inside.txt"], {
      ...options,
      cwd: join(root, "work-link"),
    });
    assert.equal(result.stdout, "called\n");
    assert.deepEqual(
      [...calls],
      [{ kind: "report", body: "inside body\nsecond line" }],
    );
    const logical = join(root, "work-link");
    const send = (path: string) =>
      run(client, ["report", "--body", "sent", "--attach", path], {
        cwd: logical,
        env: { ...options.env, PWD: logical },
      });
    await assert.rejects(send(join(logical, "escape.txt")), /--attach/u);
    await send(join(logical, "inside.txt"));
    await send(join(cwd, "inside.txt"));
    assert.equal(calls.length, 3);
    for (const call of calls.slice(1)) {
      assert.ok(call.kind === "report");
      assert.equal(call.attachments?.[0]?.name, "inside.txt");
    }
    // Outside content may still be supplied by a read authorized by the CLI.
    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        client,
        ["ask", "--body", "-"],
        options,
        (error) => (error ? reject(error) : resolve()),
      );
      child.stdin!.end("authorized outside body");
    });
    assert.deepEqual(calls.at(-1), {
      kind: "ask",
      body: "authorized outside body",
    });
  } finally {
    await receiver.close();
    await rm(root, { recursive: true, force: true });
  }
});

// The browser cannot pre-create the CLI temp base with another uid, writable
// permissions or a symlink. Register real routes and exchange real commands.
test(
  "untrusted command bases never hold a mailbox or prevent team commands",
  { skip: process.platform === "win32" },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "iori-command-test-"));
    const receiver = new LocalTeamCommand(async () => ({
      ok: true,
      text: "called",
    }));
    try {
      await receiver.listen(root);
      const safe = join(root, "safe");
      const groupWritable = join(root, "group-writable");
      const worldWritable = join(root, "world-writable");
      const linked = join(root, "linked");
      const notDirectory = join(root, "file");
      await mkdir(safe, { mode: 0o700 });
      await mkdir(groupWritable);
      await chmod(groupWritable, 0o770);
      await mkdir(worldWritable);
      await chmod(worldWritable, 0o707);
      await symlink(safe, linked, "dir");
      await writeFile(notDirectory, "untouched");
      const unsafe = [groupWritable, worldWritable, linked, notDirectory];
      const foreign = join(root, "foreign");
      await mkdir(foreign, { mode: 0o700 });
      try {
        await chown(
          foreign,
          process.getuid!() === 0 ? 1 : 0,
          process.getgid!(),
        );
        unsafe.push(foreign);
      } catch (error) {
        if (!(
          error instanceof Error &&
          "code" in error &&
          // A single-uid user namespace reports EINVAL for an unmapped uid.
          (error.code === "EPERM" || error.code === "EINVAL")
        ))
          throw error;
        t.diagnostic(
          "Cannot change uid; writable and symlink bases cover fallback on this user.",
        );
      }
      for (const base of [safe, ...unsafe]) {
        const route = await receiver.register({ conversation: "a" }, base);
        const directory = route.env.IORI_COMMAND_DIRECTORY!;
        assert.equal(dirname(directory), base === safe ? safe : tmpdir());
        const info = await lstat(directory);
        assert.equal(info.uid, process.getuid!());
        assert.equal(info.mode & 0o777, 0o700);
        const result = await promisify(execFile)(
          join(route.env.IORI_COMMAND_BIN!, "iori"),
          ["tasks"],
          { cwd: root, env: { ...process.env, ...route.env } },
        );
        assert.equal(result.stdout, "called\n");
      }
      await receiver.close();
      for (const base of [safe, groupWritable, worldWritable, foreign])
        assert.deepEqual(await readdir(base), []);
      assert.equal((await lstat(groupWritable)).mode & 0o777, 0o770);
      assert.equal((await lstat(worldWritable)).mode & 0o777, 0o707);
      assert.equal((await lstat(linked)).isSymbolicLink(), true);
      assert.equal(await readFile(notDirectory, "utf8"), "untouched");
    } finally {
      await receiver.close();
      await rm(root, { recursive: true, force: true });
    }
  },
);

async function mailboxRequest(directory: string, envelope: unknown) {
  const id = randomUUID();
  const request = join(directory, `${id}.request.json`);
  const response = join(directory, `${id}.response.json`);
  await writeFile(request + ".tmp", JSON.stringify(envelope), {
    flag: "wx",
    mode: 0o600,
  });
  await rename(request + ".tmp", request);
  let result: string | undefined;
  do {
    result = await readFile(response, "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      },
    );
    if (result === undefined) await nextTurn();
  } while (result === undefined);
  return JSON.parse(result) as { ok: boolean; data?: { transferId?: string } };
}

// A browser cannot create missing/bad local session credentials or cross a
// file-mailbox call into another conversation. Use the real ingress.
test("unauthenticated and mismatched conversation calls never reach parent commands", async () => {
  const root = await mkdtemp(join(tmpdir(), "iori-command-test-"));
  const calls: string[] = [];
  const receiver = new LocalTeamCommand(async (caller) => {
    calls.push(caller.conversation);
    return { ok: true, text: "called" };
  });
  await receiver.listen(root);
  const a = await receiver.register({ conversation: "a" }),
    b = await receiver.register({ conversation: "b", child: "worker" });
  try {
    for (const envelope of [
      { argv: ["tasks"] },
      {
        session: a.env.IORI_COMMAND_SESSION,
        auth: b.env.IORI_COMMAND_AUTH,
        argv: ["tasks"],
      },
      {
        session: b.env.IORI_COMMAND_SESSION,
        auth: a.env.IORI_COMMAND_AUTH,
        argv: ["tasks"],
      },
    ]) {
      assert.equal(
        (await mailboxRequest(a.env.IORI_COMMAND_DIRECTORY!, envelope)).ok,
        false,
      );
    }
    assert.deepEqual(calls, []);
    const result = await promisify(execFile)(
      join(
        a.env.IORI_COMMAND_BIN!,
        process.platform === "win32" ? "iori.exe" : "iori",
      ),
      ["tasks"],
      { cwd: root, env: { ...process.env, ...a.env } },
    );
    assert.equal(result.stdout, "called\n");
    assert.deepEqual(calls, ["a"]);
    a.dispose();
    while (
      await access(a.env.IORI_COMMAND_DIRECTORY!).then(
        () => true,
        () => false,
      )
    )
      await nextTurn();
  } finally {
    await receiver.close();
    await rm(root, { recursive: true, force: true });
  }
});

// A browser cannot plant a symlink in a CLI mailbox. The real ingress must
// finish handling the request without overwriting the file outside it.
test("a response temp symlink never overwrites its target outside the mailbox", async () => {
  const root = await mkdtemp(join(tmpdir(), "iori-command-test-"));
  const handled = Promise.withResolvers<void>();
  const receiver = new LocalTeamCommand(async () => {
    handled.resolve();
    return { ok: true, text: "called" };
  });
  try {
    await receiver.listen(root);
    const route = await receiver.register({ conversation: "a" });
    const victim = join(root, "victim.txt");
    await writeFile(victim, "untouched");
    const id = randomUUID();
    await symlink(
      victim,
      join(route.env.IORI_COMMAND_DIRECTORY!, `${id}.response.json.tmp`),
    );
    const request = join(
      route.env.IORI_COMMAND_DIRECTORY!,
      `${id}.request.json`,
    );
    await writeFile(
      request + ".tmp",
      JSON.stringify({
        session: route.env.IORI_COMMAND_SESSION,
        auth: route.env.IORI_COMMAND_AUTH,
        argv: ["tasks"],
      }),
    );
    await rename(request + ".tmp", request);
    await handled.promise;
    // close drains the real pending response before removing the mailbox.
    await receiver.close();
    assert.equal(await readFile(victim, "utf8"), "untouched");
  } finally {
    await receiver.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("read distinguishes old callers, plain text and JSON through the mailbox", async () => {
  const root = await mkdtemp(join(tmpdir(), "iori-command-test-"));
  const calls: TeamCommand[] = [];
  const receiver = new LocalTeamCommand(async (_, command) => {
    calls.push(command);
    return {
      ok: true,
      text: "log\u001b[31m\n\u009b",
      data: "log\u001b[31m\n\u009b",
    };
  });
  try {
    await receiver.listen(root);
    const parent = await receiver.register({ conversation: "a" });
    const child = await receiver.register({
      conversation: "a",
      child: "worker",
    });
    const run = (env: Record<string, string>, ...args: string[]) =>
      promisify(execFile)(
        join(
          env.IORI_COMMAND_BIN!,
          process.platform === "win32" ? "iori.exe" : "iori",
        ),
        ["read", ...args],
        { cwd: root, env: { ...process.env, ...env } },
      );
    await mailboxRequest(parent.env.IORI_COMMAND_DIRECTORY!, {
      session: parent.session,
      auth: parent.env.IORI_COMMAND_AUTH,
      argv: ["read", "worker"],
    });
    assert.equal(
      (await run(parent.env, "worker")).stdout,
      "log\\u001b[31m\n\\u009b\n",
    );
    const { stdout } = await run(parent.env, "worker", "--json");
    assert.equal(stdout.includes("\u009b"), false);
    assert.deepEqual(JSON.parse(stdout), {
      ok: true,
      data: "log\u001b[31m\n\u009b",
    });
    await run(child.env, "--attachment", "a", "--lines", "2-5", "--json");
    await assert.rejects(run(parent.env, "--list"));
    await assert.rejects(run(child.env, "other", "--list"));
    assert.deepEqual(calls, [
      { kind: "read", child: "worker", mode: "default" },
      { kind: "read", child: "worker", mode: "default", jsonRequested: false },
      { kind: "read", child: "worker", mode: "default", jsonRequested: true },
      {
        kind: "read",
        mode: "attachment",
        attachmentId: "a",
        lines: { start: 2, end: 5 },
        jsonRequested: true,
      },
    ]);
  } finally {
    await receiver.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("the CLI streams regular attachments in order and never sends a partial command", async () => {
  const root = await mkdtemp(join(tmpdir(), "iori-command-test-"));
  const cwd = join(root, "work");
  const calls: TeamCommand[] = [];
  const contents: Buffer[] = [];
  const receiver = new LocalTeamCommand(async (_, command) => {
    calls.push(command);
    if ("attachments" in command) {
      for (const file of command.attachments ?? [])
        contents.push(await readFile(file.tempPath));
    }
    return { ok: true, text: "called" };
  });
  try {
    await mkdir(join(cwd, "sub"), { recursive: true });
    const large = Buffer.alloc(1024 * 1024 + 13, Buffer.from([0, 255, 3]));
    const path = join(cwd, "sub", "large file.bin");
    await writeFile(path, large);
    await writeFile(join(cwd, "empty"), "");
    await writeFile(join(root, "outside"), "outside");
    await symlink(path, join(cwd, "linked"));
    await symlink(
      join(cwd, "sub"),
      join(cwd, "parent"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await receiver.listen(root);
    const route = await receiver.register({ conversation: "a" });
    const run = (...args: string[]) =>
      promisify(execFile)(
        join(
          route.env.IORI_COMMAND_BIN!,
          process.platform === "win32" ? "iori.exe" : "iori",
        ),
        args,
        { cwd, env: { ...process.env, ...route.env } },
      );
    for (const invalid of [
      "linked",
      join("parent", "large file.bin"),
      "../outside",
      join(root, "outside"),
      "sub",
    ]) {
      await assert.rejects(
        run(
          "report",
          "--body",
          "summary",
          "--attach",
          "empty",
          "--attach",
          invalid,
        ),
        /--attach/u,
      );
    }
    await assert.rejects(
      run("ask", "--body", "question", "--attach-title", "orphan"),
      /--attach-title/u,
    );
    assert.equal(calls.length, 0);
    assert.deepEqual(
      await readdir(join(root, "team-command-uploads", route.session)),
      [],
    );
    await run(
      "send",
      "worker",
      "--kind",
      "answer",
      "--reply-to",
      "q",
      "--body",
      "details",
      "--attach",
      path,
      "--attach-title",
      "log: output",
      "--attach",
      "empty",
    );
    assert.deepEqual(contents, [large, Buffer.alloc(0)]);
    const sent = calls.at(0);
    assert.ok(sent?.kind === "send");
    assert.equal(sent.replyTo, "q");
    assert.deepEqual(
      sent.attachments?.map(({ name, title, byteLength }) => ({
        name,
        title,
        byteLength,
      })),
      [
        {
          name: "large file.bin",
          title: "log: output",
          byteLength: large.length,
        },
        { name: "empty", title: undefined, byteLength: 0 },
      ],
    );
    for (const file of sent.attachments!) {
      assert.equal(
        dirname(dirname(file.tempPath)),
        join(root, "team-command-uploads"),
      );
      await assert.rejects(access(file.tempPath), { code: "ENOENT" });
    }
    for (const args of [
      ["report"],
      ["ask"],
      [
        "delegate",
        "--title",
        "task",
        "--role",
        "worker",
        "--worktree",
        "parent",
        "--difficulty",
        "low",
      ],
    ]) {
      await run(...args, "--body", "summary", "--attach", "empty");
      const command = calls.at(-1)!;
      assert.ok(
        "attachments" in command && command.attachments?.[0]?.name === "empty",
      );
    }
  } finally {
    await receiver.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("attachment chunks and references belong to one session and are reclaimed on error, inactivity, retirement and restart", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-command-test-"));
  const uploads = join(root, "team-command-uploads");
  const stale = join(uploads, randomUUID());
  const calls: Buffer[] = [];
  const receiver = new LocalTeamCommand(async (_, command) => {
    if ("attachments" in command && command.attachments?.length)
      calls.push(await readFile(command.attachments[0]!.tempPath));
    return { ok: true, text: "called" };
  });
  try {
    await mkdir(stale, { recursive: true });
    await writeFile(join(stale, randomUUID()), "interrupted");
    await receiver.listen(root);
    assert.deepEqual(await readdir(uploads), []);
    const a = await receiver.register({ conversation: "a", child: "worker" });
    const b = await receiver.register({ conversation: "a", child: "worker" });
    const request = (route: typeof a, fields: object) =>
      mailboxRequest(route.env.IORI_COMMAND_DIRECTORY!, {
        session: route.session,
        auth: route.env.IORI_COMMAND_AUTH,
        ...fields,
      });
    const sendId = randomUUID();
    const chunk = { sendId, index: 0, sequence: 0, data: "YQ==", final: false };
    assert.equal(
      (await request(a, { auth: b.env.IORI_COMMAND_AUTH, upload: chunk })).ok,
      false,
    );
    const sessionDir = join(uploads, a.session);
    await writeFile(sessionDir, "busy");
    assert.equal((await request(a, { upload: chunk })).ok, false);
    await rm(sessionDir);
    assert.equal((await request(a, { upload: chunk })).ok, true);
    const other = { ...chunk, sendId: randomUUID() };
    assert.equal((await request(a, { upload: other })).ok, true);
    assert.equal((await readdir(sessionDir)).length, 2);
    const last = {
      ...chunk,
      sequence: 1,
      final: true,
      name: "data.txt",
      data: "Yg==",
    };
    assert.equal((await request(b, { upload: last })).ok, false);
    assert.equal(
      (await request(a, { upload: { ...last, sequence: 2 } })).ok,
      false,
    );
    assert.equal((await readdir(sessionDir)).length, 1);
    assert.equal(
      (await request(a, { upload: { ...last, sendId: other.sendId } })).ok,
      true,
    );
    const later = Date.now() + 10 * 60_000;
    const clock = t.mock.method(Date, "now", () => later);
    assert.equal((await request(a, { upload: chunk })).ok, true);
    clock.mock.restore();
    assert.equal((await readdir(sessionDir)).length, 1);
    const { data } = await request(a, { upload: last });
    assert.ok(data?.transferId);
    const file = { name: last.name, transferId: data.transferId };
    const command = {
      sendId,
      argv: ["report", "--body", "done"],
      attachments: [file],
    };
    assert.equal((await request(b, command)).ok, false);
    assert.equal(
      (
        await request(a, {
          ...command,
          attachments: [{ ...file, tempPath: root }],
        })
      ).ok,
      false,
    );
    assert.equal((await request(a, { argv: command })).ok, false);
    assert.deepEqual(calls, []);
    assert.equal((await request(a, command)).ok, true);
    assert.equal((await request(a, command)).ok, false);
    assert.deepEqual(calls, [Buffer.from("ab")]);
    assert.equal((await request(b, { upload: chunk })).ok, true);
    b.dispose();
    await receiver.close();
    assert.deepEqual(await readdir(uploads), []);
  } finally {
    await receiver.close();
    await rm(root, { recursive: true, force: true });
  }
});
