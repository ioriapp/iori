import assert from "node:assert/strict";
import { test } from "node:test";
import { definitionOrder, roleOrder, worktreeOrder } from "./display-order.ts";

test("worktrees show the primary first and the newest last, breaking ties by name", () => {
  const main = { path: "/repo", primary: true, createdAt: 3 };
  const older = { path: "/repo-z", branch: "zeta", createdAt: 1 };
  const beta = { path: "/one", label: "beta", createdAt: 2 };
  const alpha = { path: "/two", label: "alpha", createdAt: 2 };
  assert.deepEqual([beta, main, alpha, older].sort(worktreeOrder), [
    main,
    older,
    alpha,
    beta,
  ]);
});

test("undated worktrees precede dated ones regardless of input order", () => {
  const unknown = { path: "/m" };
  const older = { path: "/z", createdAt: 1 };
  const newer = { path: "/a", createdAt: 2 };
  for (const items of [
    [older, newer, unknown],
    [newer, unknown, older],
    [unknown, older, newer],
    [unknown, newer, older],
    [older, unknown, newer],
    [newer, older, unknown],
  ])
    assert.deepEqual(items.sort(worktreeOrder), [unknown, older, newer]);
});

test("worktrees from older Hosts keep name and path order after the primary", () => {
  const main = { path: "/repo", primary: true };
  const alpha = { path: "/z", branch: "alpha" };
  const beta = { path: "/b", label: "beta" };
  const otherBeta = { path: "/c", label: "beta" };
  assert.deepEqual([otherBeta, beta, alpha, main].sort(worktreeOrder), [
    main,
    alpha,
    beta,
    otherBeta,
  ]);
});

test("roles use the earliest team position, with removed roles after current definitions", () => {
  const teams = [
    { roles: [{ name: "Worker" }, { name: "Reviewer" }] },
    { roles: [{ name: "Planner" }, { name: "Worker" }] },
  ];
  const compare = definitionOrder(roleOrder(teams));
  const roles = ["Retired", "Reviewer", "Worker", "Planner"];
  assert.deepEqual(roles.sort(compare), [
    "Planner",
    "Worker",
    "Reviewer",
    "Retired",
  ]);
  assert.deepEqual(["Reviewer", "Worker"].sort(compare), [
    "Worker",
    "Reviewer",
  ]);
  assert.deepEqual(roleOrder(teams.toReversed()), roleOrder(teams));
});
