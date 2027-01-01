import assert from "node:assert/strict";
import test from "node:test";
import type { PlanActivity } from "@iori/protocol";
import { translator } from "../i18n.ts";
import {
  activityDateKey,
  activityDateLabel,
  clockTimeOf,
  describePlanActivity,
  groupActivityByDate,
} from "./board-i18n.ts";

test("describePlanActivity maps every PlanActivity kind and state to event wording", () => {
  const ja = translator("ja-JP");
  const en = translator("en-US");
  const base = { at: new Date(2027, 0, 1, 9, 5).getTime(), request: false };

  assert.deepEqual(
    describePlanActivity({ ...base, kind: "goal", text: "Initial goal" }, ja),
    {
      icon: "goal",
      label: "目標を設定",
      body: "Initial goal",
      isGoal: true,
    },
  );
  assert.deepEqual(
    describePlanActivity(
      {
        ...base,
        kind: "goal",
        previousGoal: "Initial goal",
        text: "Updated goal",
        request: true,
      },
      en,
    ),
    {
      icon: "goal",
      label: "Goal updated",
      body: "Updated goal",
      isGoal: true,
    },
  );
  assert.deepEqual(
    describePlanActivity(
      { ...base, kind: "add", task: 1, title: "Write release notes" },
      ja,
    ),
    {
      icon: "add",
      subject: "Task 1",
      label: "追加",
      body: "Write release notes",
      isGoal: false,
    },
  );
  assert.deepEqual(
    describePlanActivity(
      { ...base, kind: "cancel", task: 2, reason: "Superseded" },
      ja,
    ),
    {
      icon: "cancel",
      subject: "Task 2",
      label: "キャンセル",
      body: "Superseded",
      isGoal: false,
    },
  );
  assert.deepEqual(
    describePlanActivity(
      {
        ...base,
        kind: "update",
        task: 1,
        state: "done",
        title: "Write release notes",
        checkpoint: "All sections verified",
      },
      ja,
    ),
    {
      icon: "done",
      subject: "Task 1",
      label: "完了",
      body: "Write release notes · All sections verified",
      isGoal: false,
    },
  );
  assert.deepEqual(
    describePlanActivity(
      {
        ...base,
        kind: "update",
        task: 2,
        state: "cancelled",
        reason: "No longer needed",
      },
      en,
    ),
    {
      icon: "cancel",
      subject: "Task 2",
      label: "Cancelled",
      body: "No longer needed",
      isGoal: false,
    },
  );
  assert.deepEqual(
    describePlanActivity(
      {
        ...base,
        kind: "update",
        task: 3,
        state: "in_progress",
        title: "Implement change",
        checkpoint: "Halfway done",
      },
      ja,
    ),
    {
      icon: "progress",
      subject: "Task 3",
      label: "進捗を更新",
      body: "Implement change · Halfway done",
      isGoal: false,
    },
  );
  assert.deepEqual(
    describePlanActivity(
      {
        ...base,
        kind: "update",
        task: 3,
        by: "host",
        state: "in_progress",
        title: "Implement change",
      },
      ja,
    ),
    {
      icon: "started",
      subject: "Task 3",
      label: "開始",
      body: "Implement change",
      isGoal: false,
    },
  );
  assert.deepEqual(
    describePlanActivity(
      {
        ...base,
        kind: "update",
        task: 3,
        state: "pending",
        title: "Implement change",
      },
      ja,
    ),
    {
      icon: "reset",
      subject: "Task 3",
      label: "未着手に戻す",
      body: "Implement change",
      isGoal: false,
    },
  );
  assert.deepEqual(
    describePlanActivity(
      {
        ...base,
        kind: "update",
        task: 3,
        state: "pending",
        title: "Implement change",
        checkpoint: "Paused for review",
      },
      ja,
    ),
    {
      icon: "reset",
      subject: "Task 3",
      label: "未着手に戻す",
      body: "Implement change · Paused for review",
      isGoal: false,
    },
  );
  assert.deepEqual(
    describePlanActivity(
      {
        ...base,
        kind: "update",
        task: 4,
        text: "Legacy note",
      },
      ja,
    ),
    {
      icon: "updated",
      subject: "Task 4",
      label: "更新",
      body: "Legacy note",
      isGoal: false,
    },
  );
});

test("groupActivityByDate groups events oldest-first by local calendar day and formats labels", () => {
  const day1Morning = new Date(2026, 11, 31, 9, 5).getTime();
  const day1Evening = new Date(2026, 11, 31, 22, 15).getTime();
  const day2Morning = new Date(2027, 0, 1, 8, 30).getTime();
  const events: PlanActivity[] = [
    { at: day1Morning, kind: "goal", request: false, text: "g1" },
    { at: day1Evening, kind: "add", request: false, task: 1, title: "t1" },
    { at: day2Morning, kind: "update", request: false, task: 1, state: "done" },
  ];

  const groups = groupActivityByDate(events);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]!.key, activityDateKey(day1Morning));
  assert.deepEqual(
    groups[0]!.items.map((item) => item.sourceIndex),
    [0, 1],
  );
  assert.equal(groups[1]!.key, activityDateKey(day2Morning));
  assert.deepEqual(
    groups[1]!.items.map((item) => item.sourceIndex),
    [2],
  );

  assert.equal(activityDateLabel(day2Morning, "ja-JP"), "2027年1月1日");
  assert.equal(activityDateLabel(day2Morning, "en-US"), "Jan 1, 2027");
  assert.equal(clockTimeOf(day1Morning, "ja-JP"), "09:05");
  assert.match(clockTimeOf(day1Morning, "en-US"), /^09:05\s?AM$/u);
});
