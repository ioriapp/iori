import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Event } from "@iori/protocol";
import { CliDiscovery } from "./cli-discovery.ts";
import { cliDefinitions } from "./definitions.ts";

const grok = cliDefinitions.find((definition) => definition.id === "grok")!;
const otherVersion = "2026.12.04-3564be9";
const unifiedVersion = "grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]";

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "iori-cli-discovery-"));
  const home = process.env.HOME;
  process.env.HOME = directory;
  const controller = new AbortController();
  t.after(async () => {
    controller.abort();
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
    await rm(directory, { recursive: true, force: true });
  });
  const executable = join(directory, "shell");
  await writeFile(
    executable,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> "$HOME/shell-calls"\nexport PATH="$HOME"\nexec /bin/bash --noprofile --norc "$@"\n`,
    { mode: 0o700 },
  );
  const shell = { id: "bash", label: "Bash", executable, args: [] };
  const events: Event[] = [];
  const discovery = new CliDiscovery(controller.signal, (event) =>
    events.push(event),
  );
  const install = (command: string, version: string, code = 0) =>
    writeFile(
      join(directory, command),
      `#!/bin/sh\nprintf '%s\\n' '${version}'\nexit ${code}\n`,
      { mode: 0o700 },
    );
  const shellCalls = () => readFile(join(directory, "shell-calls"), "utf8");
  return { shell, discovery, events, install, shellCalls };
}

const options = { skip: process.platform === "win32" };

for (const alias of ["cursor-agent", "agent"]) {
  test(
    `a ${alias} command that is not Grok Build is not detected`,
    options,
    async (t) => {
      const { discovery, shell, install, events } = await fixture(t);
      await install(alias, otherVersion);
      assert.deepEqual(await discovery.list([grok], shell), [undefined]);
      assert.equal(await discovery.resolve(grok, shell), undefined);
      assert.deepEqual(events, []);
    },
  );

  test(
    `a unified ${alias} command is detected as Grok Build in the first list`,
    options,
    async (t) => {
      const { discovery, shell, install, events } = await fixture(t);
      await install(alias, unifiedVersion);
      assert.deepEqual(await discovery.list([grok], shell), [alias]);
      assert.equal(await discovery.resolve(grok, shell, true), alias);
      assert.deepEqual(
        events
          .filter((event) => event.type === "cli.version")
          .map((event) => event.cliId),
        [grok.id],
      );
    },
  );
}

test(
  "the primary matching command takes precedence over its alias",
  options,
  async (t) => {
    const { discovery, shell, install } = await fixture(t);
    await install("cursor-agent", unifiedVersion);
    await install("grok", unifiedVersion);
    assert.deepEqual(await discovery.list([grok], shell), ["grok"]);
    assert.equal(await discovery.resolve(grok, shell), "grok");
    await install("grok", otherVersion);
    assert.equal(await discovery.resolve(grok, shell, true), "grok");
    assert.deepEqual(await discovery.list([grok], shell), ["grok"]);
  },
);

test(
  "a failed version probe does not detect Grok Build",
  options,
  async (t) => {
    const { discovery, shell, install, events } = await fixture(t);
    await install("cursor-agent", unifiedVersion, 1);
    assert.deepEqual(await discovery.list([grok], shell), [undefined]);
    assert.equal(await discovery.resolve(grok, shell), undefined);
    assert.deepEqual(events, []);
  },
);

test(
  "replacing the executable reclassifies the same command",
  options,
  async (t) => {
    const { discovery, shell, install, shellCalls } = await fixture(t);
    await install("cursor-agent", unifiedVersion);
    assert.deepEqual(await discovery.list([grok], shell), ["cursor-agent"]);
    const calls = await shellCalls();
    assert.equal(await discovery.resolve(grok, shell, true), "cursor-agent");
    assert.equal(await shellCalls(), calls);
    await install("cursor-agent", otherVersion);
    assert.equal(await discovery.resolve(grok, shell, true), undefined);
    assert.deepEqual(await discovery.list([grok], shell), [undefined]);
    await install("cursor-agent", unifiedVersion);
    assert.deepEqual(await discovery.list([grok], shell), ["cursor-agent"]);
  },
);

test(
  "the primary Grok command is listed without a version probe",
  options,
  async (t) => {
    const { discovery, shell, install, shellCalls, events } = await fixture(t);
    await install("grok", unifiedVersion);
    assert.deepEqual(await discovery.list([grok], shell), ["grok"]);
    const calls = await shellCalls();
    assert.doesNotMatch(calls, /--version/u);
    assert.equal(await discovery.resolve(grok, shell, true), "grok");
    assert.equal(await shellCalls(), calls);

    const probe = await discovery.probeVersion(grok.id, shell, "grok");
    await probe.pending;
    assert.deepEqual(events, [
      {
        type: "cli.version",
        shell: shell.id,
        cliId: grok.id,
        version: "2.0.15",
      },
    ]);
  },
);
