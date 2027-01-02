import assert from "node:assert/strict";
import test from "node:test";
import {
  childHandoffText,
  childTeamText,
  fixedTeamText,
  parentHandoffText,
  parentTeamText,
  teamCheckInNotice,
  teamOfficialNotice,
  teamStallNotice,
  updateTeamCommandLocation,
} from "./team-text.ts";

const emptyTeam = {
  name: "Development",
  description: "",
  instruction: "",
  parent: { id: "parent", cli: "codex", model: "", tools: [], minimum: "" },
  roles: [],
};
const emptyRole = {
  id: "worker",
  name: "Worker",
  when: "",
  candidates: [],
  instruction: "",
  request: "",
  report: "",
};

test("親の固定指示は依頼の本文と添付、最新の1通と履歴、質問への回答を区別する", () => {
  const { parent } = fixedTeamText;
  assert.match(
    parent,
    /body states goal, scope, exclusions.*verification steps.*completion criteria/,
  );
  assert.match(parent, /--attach PATH.*--attach-title TITLE/);
  assert.match(parent, /--continue body is self-contained/);
  assert.match(
    parent,
    /iori read CHILD_ID.*latest message.*attachments.*unanswered questions/,
  );
  assert.match(
    parent,
    /--list.*--after ID.*--message ID.*--attachment ID.*--lines A-B/,
  );
  assert.doesNotMatch(parent, /--all/);
  assert.match(parent, /iori send CHILD_ID --kind answer \[--reply-to ID\]/);
});

test("親チームの固定指示はGoalを1〜2文に保ち、詳細な作業項目をPlanのタスクへ書くよう伝える", () => {
  assert.match(
    parentTeamText(emptyTeam),
    /write a 1-2 sentence goal and detailed tasks with iori plan\./,
  );
});

test("子の固定指示は報告に必要な根拠を求め、配送ファイルと同じタスクの履歴の読み方を分ける", () => {
  const { child } = fixedTeamText;
  assert.match(
    child,
    /iori report.*--attach PATH.*conclusion.*verification results.*evidence.*unverified.*risks.*decisions/,
  );
  assert.match(child, /delivery files.*file-reading tool/);
  assert.match(
    child,
    /this task.*iori read --list.*--message ID.*--attachment ID.*--lines A-B/,
  );
  assert.doesNotMatch(child, /only for the parent/);
});

test("本文の渡し方のWindows向けの注意は、Windowsの親と子の固定指示だけに入る", () => {
  assert.doesNotMatch(fixedTeamText.parent + fixedTeamText.child, /On Windows/);
  for (const windows of [false, true]) {
    const command = { directory: "/iori", windows };
    for (const text of [
      parentTeamText(emptyTeam, command),
      childTeamText(emptyRole, command),
    ])
      assert.equal(text.includes("On Windows"), windows);
  }
});

test("保存済みの指示の実行ファイルの場所は旧形式でも現行形式でも差し替わり、役割の文は残る", () => {
  const legacy =
    "Use iori first. Only if iori is not found, retry the same command using the executable path below instead of the word iori; keep its arguments. Linux bash/zsh/sh/fish: /old/iori. Do not stop at command not found.";
  for (const windows of [false, true]) {
    const current = childTeamText(emptyRole, { directory: "/new", windows });
    for (const saved of [
      current.replaceAll("/new", "/old"),
      current.replace(/Use iori; .*?command not found\./u, legacy),
    ]) {
      assert.match(saved, /\/old/);
      assert.equal(
        updateTeamCommandLocation(`${saved}\nRole text`, "/new", windows),
        `${current}\nRole text`,
      );
    }
  }
});

test("常に注入する固定文はバイト数の上限を超えない", () => {
  assert.ok(Buffer.byteLength(fixedTeamText.parent) <= 2600);
  assert.ok(Buffer.byteLength(fixedTeamText.child) <= 1150);
  // Windows adds the quoting note and three forms of the command path.
  const command = { directory: "C:\\iori", windows: true };
  const [parent] = parentTeamText(emptyTeam, command).split("\n\n");
  const [child] = childTeamText(emptyRole, command).split("\n\n");
  assert.ok(Buffer.byteLength(parent!) <= 2800);
  assert.ok(Buffer.byteLength(child!) <= 1350);
});

test("5回連続の交代で各回の依頼と直近の報告だけを渡し、配送のバイト数が増えない", () => {
  const sizes = new Set<number>();
  for (let n = 1; n <= 5; n++) {
    const text = childHandoffText({
      request: { eventId: `request-${n}`, text: `現行の要件${n}に従う` },
      previous: {
        cli: "codex",
        outcome: {
          state: "finished",
          decision: "reject",
          reason: "再接続を要確認",
        },
        worktree: { same: true, path: "/repo" },
      },
      latestReport: { eventId: `report-${n}`, text: `検証${n}完了` },
      messageCount: 10 + n * 2,
      attachmentCount: n + 1,
    });
    sizes.add(Buffer.byteLength(text));
    assert.deepEqual(text.match(/現行の要件\d/gu), [`現行の要件${n}`]);
    assert.deepEqual(text.match(/検証\d完了/gu), [`検証${n}完了`]);
    assert.match(text, /reject.*再接続を要確認/);
    assert.match(text, /git status and the diff/);
    assert.ok(text.includes(`${10 + n * 2} messages, ${n + 1} attachments`));
    assert.match(
      text,
      /iori read --list.*iori read --message ID.*iori read --attachment ID/,
    );
  }
  assert.equal(sizes.size, 1);
});

test("旧報告は文字の途中で切らず冒頭の抜粋と原文の取得方法を渡し、削除済みの作業場所を区別する", () => {
  const text = childHandoffText({
    request: { eventId: "r", text: "修正を続ける" },
    previous: { cli: "codex", outcome: { state: "reported" }, worktree: null },
    latestReport: { eventId: "result", text: "完了👍詳細".repeat(1000) },
    reportExcerptChars: 3,
    messageCount: 2,
    attachmentCount: 0,
  });
  assert.match(text, /worktree was removed/);
  assert.match(
    text,
    /opening excerpt.*evidence only\)\n\n完了👍\n\n.*iori read --message result/,
  );
  assert.doesNotMatch(text, /詳細|summary/i);
});

test("別の作業場所から交代するときは質問と回答を対応付け、重複する未配送の指示を1回だけ渡す", () => {
  const answer = {
    kind: "answer" as const,
    eventId: "a",
    text: "対象はPC",
    question: { eventId: "q", text: "どの端末か" },
  };
  const text = childHandoffText({
    request: { eventId: "initial", text: "再接続を確認" },
    previous: {
      cli: "codex",
      outcome: { state: "question" },
      worktree: { same: false, path: "/repo/other" },
    },
    updates: [
      answer,
      answer,
      { kind: "revise", eventId: "fix", text: "再試行を追加" },
    ],
    messageCount: 4,
    attachmentCount: 0,
  });
  assert.match(
    text,
    /再接続を確認.*question q.*どの端末か.*answer a.*対象はPC.*revise fix.*再試行を追加/s,
  );
  assert.equal(text.match(/対象はPC/gu)?.length, 1);
  assert.match(text, /"question" before handoff/);
  assert.match(text, /worked in \/repo\/other/);
});

test("公式経路で親へ渡す通知は件数と子の確認の有無だけで決まる", () => {
  assert.equal(
    teamOfficialNotice(0),
    "[iori] 1 team update arrived. Run iori tasks and iori read to check.",
  );
  assert.equal(
    teamOfficialNotice(2.5, { hasHealthCheck: true }),
    "[iori] 2 team updates arrived (including child health check). Run iori tasks and iori read to check.",
  );
});

test("新しい親に現在のPlanと確認手順を渡し、過去の目標を省いてユーザーのメモを分ける", () => {
  const text = parentHandoffText({
    plan: {
      goal: "接続を復元する",
      tasks: [
        {
          number: 4,
          title: "再接続の確認",
          state: "in_progress",
          checkpoint: "PCは確認済み",
          updatedAt: 1,
          added: false,
        },
      ],
      activity: [
        { at: 1, kind: "goal", request: true, previousGoal: "旧目標" },
      ],
    },
    tasks: [],
    note: "Mobileを優先\n変更はまだ公開しない",
  });
  assert.match(text, /iori plan show/);
  assert.match(text, /iori tasks/);
  assert.match(text, /iori read CHILD_ID/);
  assert.match(text, /## Current plan\n[\s\S]*接続を復元する/);
  assert.match(text, /Task 4.*in_progress.*再接続の確認.*PCは確認済み/);
  assert.doesNotMatch(text, /旧目標/);
  assert.match(
    text,
    /## Note from the user\n+Mobileを優先\n変更はまだ公開しない/,
  );
});

test("Planやメモがなくても全件の進行状況と直近10件の判定・報告を引き継ぐ", () => {
  const worker = {
    taskId: "task1",
    childId: "c1",
    role: "Worker",
    title: "接続を修正",
  };
  const text = parentHandoffText({
    tasks: [
      {
        ...worker,
        state: "running",
        planNumber: 3,
        worktree: "/src",
        branch: "fix",
      },
      {
        ...worker,
        state: "waiting",
        childId: "c2",
        taskId: "task2",
        waitingReasons: ["capacity"],
      },
      {
        ...worker,
        state: "reported",
        childId: "c3",
        taskId: "task3",
        reportFiles: ["report.md"],
      },
      {
        ...worker,
        state: "question",
        childId: "c4",
        taskId: "task4",
        questionFiles: ["question.md"],
      },
      ...Array.from({ length: 11 }, (_, index) => ({
        ...worker,
        taskId: `done-${index}`,
        childId: `finished-${index}`,
        state: "finished",
        decision: "accept" as const,
        reason: "確認済み",
        reportFiles: [`done-${index}.md`],
      })),
    ],
  });
  assert.match(
    text,
    /Task 3.*running.*Worker.*接続を修正.*task1.*c1.*\/src.*fix/,
  );
  assert.match(text, /waiting.*c2.*capacity/);
  assert.match(text, /reported.*c3.*report\.md/);
  assert.match(text, /question.*c4.*question\.md/);
  assert.doesNotMatch(text, /done-0|## Current plan|## Note from the user/);
  assert.match(text, /finished-1\b.*accept.*確認済み.*done-1\.md/);
  assert.match(text, /finished-10.*done-10\.md/);
});

test("引き継ぎ文書に空の見出しや未指定の項目を残さない", () => {
  const text = parentHandoffText({
    plan: { tasks: [], activity: [], goal: "" },
    tasks: [],
    note: "  ",
  });
  assert.doesNotMatch(text, /## |undefined|Previous parent|Handed off at/);
});

test("止まりの知らせは1件の書式と複数件の連結を保ち、制御文字を1行へ潰す", () => {
  assert.equal(
    teamStallNotice([
      { role: "Worker", title: "Alpha", childId: "c1", reason: "output" },
    ]),
    '[iori] Worker "Alpha" is not responding (no output for 2m). Read its screen with iori screen c1, act once, and do not check it again.',
  );
  assert.equal(
    teamStallNotice([{ title: "NoRole", childId: "c2", reason: "stopped" }]),
    '[iori] "NoRole" is not responding (a command it started is stopped). Read its screen with iori screen c2, act once, and do not check it again.',
  );
  assert.equal(
    teamStallNotice([
      {
        role: "Worker\r",
        title: "First\nline",
        childId: "c1",
        reason: "output",
      },
      {
        role: "Reviewer",
        title: "Second",
        childId: "c2\n",
        reason: "stopped",
      },
    ]),
    '[iori] Worker  "First line" is not responding (no output for 2m). Read its screen with iori screen c1; Reviewer "Second" is not responding (a command it started is stopped). Read its screen with iori screen c2 , act once, and do not check it again.',
  );
});

test("作業中の確認の知らせは1件と複数件の文形を保ち、制御文字を1行へ潰す", () => {
  assert.equal(
    teamCheckInNotice([
      { role: "Worker", title: "Alpha", childId: "c1", minutes: 30 },
    ]),
    '[iori] Worker "Alpha" has been working for 30m. Read its screen with iori screen c1. If it repeats itself or works off task, act; otherwise do nothing.',
  );
  assert.equal(
    teamCheckInNotice([
      {
        role: "Worker\r",
        title: "First\nline",
        childId: "c1",
        minutes: 15,
      },
      { role: "Reviewer", title: "Second", childId: "c2\n", minutes: 15 },
    ]),
    '[iori] Worker  "First line" has been working for 15m. Read its screen with iori screen c1; Reviewer "Second" has been working for 15m. Read its screen with iori screen c2 . If one repeats itself or works off task, act; otherwise do nothing.',
  );
});
