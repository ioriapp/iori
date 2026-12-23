import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { HeadlessEmulator } from "../terminal/daemon/headless-emulator.ts";
import { HostStore } from "../store.ts";
import {
  collectExternalSessions,
  projectSuggestions,
  resolveExternalSession,
  storedCliSessions,
} from "./external-sessions.ts";

test("チームの子の会話を外部の会話一覧とフォルダー候補から除外する", async (t) => {
  const store = new HostStore(":memory:");
  t.after(() => store.close());
  const cwd = await realpath(tmpdir());
  const cli = { id: "codex", name: "Codex" };
  const terminalId = "child-terminal";
  store.putTerminal({
    id: terminalId,
    title: cli.name,
    cwd,
    state: "running",
    shell: "sh",
    restartPending: false,
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
    imageSequence: 0,
    snapshot: null,
    createdAt: 1,
  });
  store.setTerminalCli(terminalId, {
    cli,
    command: "codex",
    session: { id: "child-session" },
  });
  store.putTeamChild({
    id: "child",
    terminalId,
    task: "task",
    conversation: "team-conversation",
    title: "Work",
    roleId: "role",
    difficulty: "medium",
    worktree: "none",
    requestFile: "request",
    reportFiles: [],
    questionFiles: [],
    state: "running",
    createdAt: 1,
  });
  const screen = new HeadlessEmulator({ cols: 80, rows: 24 });
  store.putFinalScreen({
    terminalId: "completed",
    title: "Completed",
    cliId: cli.id,
    cliName: cli.name,
    cliSessionId: "completed-session",
    cols: 80,
    rows: 24,
    snapshot: screen.getSnapshot(),
    archivedAt: 1,
  });
  screen.dispose();
  const { sessions } = await collectExternalSessions(
    [
      {
        cliId: cli.id,
        cliName: cli.name,
        list: async () => [
          { sessionId: "child-session", cwd, updatedAt: 1 },
          { sessionId: "completed-session", cwd, updatedAt: 2 },
        ],
      },
    ],
    undefined,
    () => storedCliSessions(store),
  );
  assert.deepEqual(
    { sessions, folders: projectSuggestions(sessions, [], 1).folders },
    { sessions: [], folders: [] },
  );
});

test("会話のパス・ID・秘密を検査し、既存 Terminal とサイドバーに照合する", async (t) => {
  const dir = await realpath(
    await mkdtemp(join(tmpdir(), "iori-cli-sessions-")),
  );
  t.after(() => rm(dir, { recursive: true, force: true }));
  const worktree = join(dir, "worktree");
  const alias = join(dir, "alias");
  const file = join(dir, "file");
  await mkdir(worktree);
  await symlink(worktree, alias, "junction");
  await writeFile(file, "");
  const store = new HostStore(":memory:");
  t.after(() => store.close());
  const cli = { id: "claude", name: "Claude Code" };
  store.putTerminal({
    id: "terminal",
    title: cli.name,
    cwd: dir,
    state: "exited",
    shell: "sh",
    restartPending: true,
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
    imageSequence: 0,
    snapshot: null,
    createdAt: 1,
  });
  store.setTerminalCli("terminal", {
    cli,
    command: "claude",
    session: { id: "saved" },
    resumePending: true,
  });
  const row = {
    sessionId: "saved",
    cwd: alias,
    updatedAt: 5,
    sessionFile: file,
  };
  const claude = {
    cliId: cli.id,
    cliName: cli.name,
    list: async () => [
      { ...row, updatedAt: 2, title: "古い題名" },
      {
        ...row,
        title: " Authorization: Bearer example\napi_key=example\u202e ",
      },
      { ...row, sessionId: "other", cwd: dir, updatedAt: 4 },
      { ...row, sessionId: "-option" },
      { ...row, sessionId: "bad\n" },
      { ...row, sessionId: " " },
      { ...row, sessionId: "missing", cwd: join(dir, "removed") },
      { ...row, sessionId: "file", cwd: file },
      { ...row, sessionId: "relative", cwd: "." },
    ],
  };
  const codex = {
    cliId: "codex",
    cliName: "Codex",
    list: async () => [{ ...row, cwd: worktree, updatedAt: 6 }],
  };
  const broken = {
    cliId: "broken",
    cliName: "broken",
    list: async () => {
      throw new Error("failed");
    },
  };
  const open = () => storedCliSessions(store);
  const all = await collectExternalSessions(
    [claude, codex, broken],
    undefined,
    open,
  );
  assert.equal(all.supported, true);
  assert.equal(all.failed, undefined);
  assert.deepEqual(all.sessions, [
    {
      cliId: "codex",
      cliName: "Codex",
      sessionId: "saved",
      cwd: worktree,
      updatedAt: 6,
    },
    {
      cliId: "claude",
      cliName: "Claude Code",
      sessionId: "saved",
      cwd: worktree,
      updatedAt: 5,
      title: "Authorization: Bearer [redacted] api_key=[redacted]",
      openTerminalId: "terminal",
      resumePending: true,
    },
    {
      cliId: "claude",
      cliName: "Claude Code",
      sessionId: "other",
      cwd: dir,
      updatedAt: 4,
    },
  ]);
  assert.deepEqual(
    (await collectExternalSessions([claude, codex], alias, open)).sessions,
    all.sessions.slice(0, 2),
  );
  assert.deepEqual(await collectExternalSessions([broken], undefined, open), {
    sessions: [],
    supported: true,
    failed: true,
  });
  assert.deepEqual(await collectExternalSessions([], undefined, open), {
    sessions: [],
    supported: false,
  });
  const history = [
    {
      path: dir,
      workspacePath: dir,
      inSidebar: true,
      kind: "git" as const,
      openedAt: 1,
      worktrees: [{ path: worktree, detached: false, primary: false }],
    },
  ];
  const { folders } = projectSuggestions(all.sessions, history, 2);
  assert.deepEqual(folders, [
    {
      path: worktree,
      name: "worktree",
      updatedAt: 6,
      cliIds: ["codex", "claude"],
      inSidebar: true,
    },
    {
      path: dir,
      name: basename(dir),
      updatedAt: 4,
      cliIds: ["claude"],
      inSidebar: true,
    },
  ]);
  assert.deepEqual(projectSuggestions(all.sessions, [], 1).folders, [
    {
      path: worktree,
      name: "worktree",
      updatedAt: 6,
      cliIds: ["codex", "claude"],
    },
  ]);
});

test("外部の会話の再開時に ID と実際のフォルダーを照合し、ファイルを特定する", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "iori-cli-resume-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = join(dir, "worktree");
  await mkdir(cwd);
  const alias = join(dir, "alias");
  await symlink(cwd, alias, "junction");
  const id = "saved";
  const row = { sessionId: id, cwd: alias, updatedAt: 1 };
  const file = join(cwd, "session.jsonl");
  const saved = { ...row, sessionFile: file };
  const other = { ...row, cwd: tmpdir() };
  assert.deepEqual(await resolveExternalSession([row], id, cwd), { id });
  assert.deepEqual(
    await resolveExternalSession(
      [saved, other, { ...saved, updatedAt: 2 }],
      id,
      cwd,
    ),
    { id, file },
  );
  assert.equal(await resolveExternalSession([other], id, cwd), undefined);
  assert.equal(
    await resolveExternalSession([saved], "missing", cwd),
    undefined,
  );
  assert.equal(
    await resolveExternalSession(
      [{ ...row, sessionId: "-option" }],
      "-option",
      cwd,
    ),
    undefined,
  );
  for (const conflict of [row, { ...row, sessionFile: file + ".old" }])
    assert.equal(
      await resolveExternalSession(
        [saved, { ...conflict, updatedAt: 3 }],
        id,
        cwd,
      ),
      undefined,
    );
});
