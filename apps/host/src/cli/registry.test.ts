import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Event } from "@iori/protocol";
import { HostStore } from "../store.ts";
import { CliRegistry } from "./registry.ts";

test("利用枠の監視開始と初回応答でpendingを知らせ、一覧に定義と取得中の枠群を載せる", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-registry-usage-"));
  const previousHome = process.env.HOME;
  const previousPath = process.env.PATH;
  const bin = join(root, "bin");
  const folder = join(root, "cli-definitions", "pending-cli");
  await mkdir(bin, { recursive: true });
  await mkdir(folder, { recursive: true });
  const executable = join(bin, "pending-cli");
  await writeFile(executable, "#!/bin/sh\nexit 0\n");
  await chmod(executable, 0o755);
  await writeFile(
    join(folder, "definition.json"),
    JSON.stringify({
      schema: 1,
      id: "pending-cli",
      name: "Pending CLI",
      command: { shell: executable },
      usage: { script: "usage.mjs" },
      usageMappings: [
        {
          kind: "provider",
          name: "provider-x",
          target: { cli: "claude" },
        },
      ],
      usageGroups: ["Group A"],
      usageNamedGroupsOnly: true,
    }),
  );
  await writeFile(
    join(folder, "usage.mjs"),
    'console.log(JSON.stringify({ windows: [{ minutes: 300, remaining: 80, name: "Group B" }] }));\n',
  );
  process.env.HOME = root;
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  t.after(async () => {
    process.env.HOME = previousHome;
    process.env.PATH = previousPath;
    await rm(root, { recursive: true, force: true });
  });
  const events: Event[] = [];
  let firstUsage: () => void = () => {};
  const firstUsageEvent = new Promise<void>((resolve) => {
    firstUsage = resolve;
  });
  const store = new HostStore(":memory:");
  store.setCliUsageMappings("pending-cli", [
    { kind: "model", name: "picked-model", target: null },
  ]);
  const registry = new CliRegistry(
    store,
    (event) => {
      events.push(event);
      if (
        event.type === "cli.usage" &&
        event.cliId === "pending-cli" &&
        event.pending === false &&
        event.usage
      )
        firstUsage();
    },
    root,
  );
  try {
    const shell = {
      id: "bash",
      label: "Bash",
      executable: "/bin/bash",
      args: [],
    };
    const response = await registry.list(shell);
    assert.ok(response.ok);
    const cli = response.result.clis.find(
      (entry) => entry.id === "pending-cli",
    );
    assert.ok(cli);
    assert.deepEqual(cli.defaultUsageMappings, [
      {
        kind: "provider",
        name: "provider-x",
        target: { cli: "claude" },
      },
    ]);
    assert.deepEqual(cli.usageMappings, [
      { kind: "model", name: "picked-model", target: null },
    ]);
    assert.deepEqual(cli.usageGroups, ["Group A"]);
    assert.equal(cli.usageNamedGroupsOnly, true);
    assert.ok(
      events.some(
        (event) =>
          event.type === "cli.usage" &&
          event.cliId === "pending-cli" &&
          event.pending === true,
      ),
    );
    await firstUsageEvent;
    const second = await registry.list(shell);
    assert.ok(second.ok);
    const source = second.result.usageSources?.find(
      (entry) => entry.cli === "pending-cli",
    );
    assert.deepEqual(source, {
      cli: "pending-cli",
      name: "Pending CLI",
      namedGroups: ["Group A", "Group B"],
      namedGroupsOnly: true,
      usagePools: [],
    });

    await t.test(
      "未取得のままの利用枠は割り当てで再取得せず、明示更新でも再評価しない",
      async () => {
        const calls = join(root, "usage-reads");
        await writeFile(
          join(folder, "usage.mjs"),
          `import {appendFileSync} from "node:fs"; appendFileSync(${JSON.stringify(calls)}, "x");`,
        );
        const unavailable = Promise.withResolvers<void>();
        let changes = 0;
        registry.onUsageChanged = () => {
          changes++;
          unavailable.resolve();
        };
        await registry.list(shell, true);
        await unavailable.promise;
        assert.equal(registry.usage.has("pending-cli"), false);
        await registry.list(shell, "assignment");
        await registry.requestUsageRefresh("pending-cli");
        assert.equal(await readFile(calls, "utf8"), "xx");
        assert.equal(changes, 1);
      },
    );
  } finally {
    await registry.close();
    store.close();
  }
});

test("クレジットのみで周期枠が空の応答では保存済みの名前付き利用枠グループを消さない", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-registry-groups-"));
  const previousHome = process.env.HOME;
  const previousPath = process.env.PATH;
  const bin = join(root, "bin");
  const folder = join(root, "cli-definitions", "groups-cli");
  await mkdir(bin, { recursive: true });
  await mkdir(folder, { recursive: true });
  const executable = join(bin, "groups-cli");
  await writeFile(executable, "#!/bin/sh\nexit 0\n");
  await chmod(executable, 0o755);
  await writeFile(
    join(folder, "definition.json"),
    JSON.stringify({
      schema: 1,
      id: "groups-cli",
      name: "Groups CLI",
      command: { shell: executable },
      usage: { script: "usage.mjs" },
      usageNamedGroupsOnly: true,
    }),
  );
  const usageScript = join(folder, "usage.mjs");
  await writeFile(
    usageScript,
    `console.log(JSON.stringify({ windows: [
      { minutes: 300, remaining: 80, name: "Pool A", modelPatterns: ["model-a*"], modelLabels: ["Model A"] },
      { minutes: 300, remaining: 60, name: "Display" }
    ] }));\n`,
  );
  process.env.HOME = root;
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  t.after(async () => {
    process.env.HOME = previousHome;
    process.env.PATH = previousPath;
    await rm(root, { recursive: true, force: true });
  });
  const shell = {
    id: "bash",
    label: "Bash",
    executable: "/bin/bash",
    args: [],
  };
  const pools = [
    { name: "Pool A", modelPatterns: ["model-a*"], modelLabels: ["Model A"] },
  ];
  const store = new HostStore(":memory:");
  const listeners = new Set<
    (event: Extract<Event, { type: "cli.usage" }>) => void
  >();
  const publish = (event: Event) => {
    if (event.type !== "cli.usage" || event.cliId !== "groups-cli") return;
    for (const listener of [...listeners]) listener(event);
  };
  const waitForUsage = (
    predicate: (event: Extract<Event, { type: "cli.usage" }>) => boolean,
  ) =>
    new Promise<Extract<Event, { type: "cli.usage" }>>((resolve) => {
      const listener = (event: Extract<Event, { type: "cli.usage" }>) => {
        if (!predicate(event)) return;
        listeners.delete(listener);
        resolve(event);
      };
      listeners.add(listener);
    });
  const registry = new CliRegistry(store, publish, root);
  try {
    const firstUsage = waitForUsage(
      (event) => event.pending === false && event.usage !== undefined,
    );
    const response = await registry.list(shell);
    assert.ok(response.ok);
    const event = await firstUsage;
    assert.deepEqual(event.usagePools, pools);
    assert.deepEqual(store.cliUsageGroups("groups-cli"), pools);

    await writeFile(
      usageScript,
      `console.log(JSON.stringify({ windows: [], credits: { unit: "credits", remaining: 50 } }));\n`,
    );
    const creditsOnly = waitForUsage(
      (event) =>
        event.pending !== true && event.usage?.credits?.remaining === 50,
    );
    await registry.requestUsageRefresh("groups-cli");
    const updated = await creditsOnly;
    assert.deepEqual(updated.usagePools, pools);
    assert.deepEqual(store.cliUsageGroups("groups-cli"), pools);
    assert.deepEqual(registry.usagePools("groups-cli"), pools);
  } finally {
    await registry.close();
    store.close();
  }
});
