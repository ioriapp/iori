import assert from "node:assert/strict";
import test from "node:test";
import {
  parentHandoffText,
  teamCheckInNotice,
  teamOfficialNotice,
  teamStallNotice,
} from "./team-text.ts";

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
