import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { linkGit, writeFakeCli } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import { actorCommand } from "../../verification/host/scripted-definition.mjs";

test("チームの親と子は再開・引き継ぎ・Host 再起動でも個別のルールを受け取る", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    const bin = join(dataRoot, "bin");
    await linkGit(bin);
    await writeFakeCli(
      bin,
      "agy",
      `
if (process.argv.includes("--version") || process.argv.includes("--help")) {
  console.log("Antigravity CLI 1.6.7");
} else {
  const resume = process.argv.indexOf("--conversation");
  const prompt = process.argv.indexOf("-i");
  const argv = process.argv.slice(2);
  const { writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  await writeFile(join(${JSON.stringify(dataRoot)}, "agy-launch-" + process.pid + ".json"), JSON.stringify({
    directory: process.env.IORI_TEAM_FILES_DIRECTORY,
    port: process.env.IORI_PORT,
    directories: argv.filter((_, index) => argv[index - 1] === "--add-dir"),
    ...(resume !== -1 && { resume: process.argv[resume + 1] }),
    ...(prompt !== -1 && { prompt: process.argv[prompt + 1] }),
  }));
  console.log((resume === -1 ? "AGY_STARTED:" : "AGY_RESUMED:") + process.pid);
  if (resume === -1) {
    const { hook } = await import(${JSON.stringify(new URL("../../verification/host/send-hook.mjs", import.meta.url).href)});
    await hook("SessionStart", { conversationId: "session-before-resume" });
  }
  await import(${JSON.stringify(new URL("../../verification/host/scripted-cli.mjs", import.meta.url).href)});
}
`,
    );
    const workspace = join(dataRoot, "repository");
    await mkdir(workspace);
    execFileSync("git", ["-C", workspace, "init", "-b", "main"]);
    await client.request("folders.open", { path: workspace });
    const parentText = "Parent instruction marker";
    const childText = "Worker instruction marker";
    const parentCandidate = {
      id: "parent",
      cli: "antigravity",
      model: "",
      tools: [],
      minimum: "",
    };
    const { saved } = await client.request("teams.create", {
      definition: {
        name: "Role rules",
        description: "",
        instruction: parentText,
        parent: parentCandidate,
        roles: [
          {
            id: "worker",
            name: "Worker",
            when: "",
            limit: "",
            reuse: true,
            split: false,
            instruction: childText,
            request: "",
            report: "",
            candidates: {
              high: [],
              medium: [{ ...parentCandidate, id: "worker-cli" }],
              low: [],
            },
          },
        ],
      },
    });
    await client.request("teams.settings", {
      defaultTeam: saved.id,
      limits: {},
    });
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal } = await client.request("team.launch", {
      teamId: saved.id,
      cwd: workspace,
    });
    const parent = await client.terminal(terminal.id);
    const readLaunch = async (output, marker = /AGY_STARTED:(\d+)/u) => {
      const match = output.match(marker);
      assert.ok(match, "Expected the CLI to report its launch");
      return JSON.parse(
        await readFile(
          join(dataRoot, "agy-launch-" + match[1] + ".json"),
          "utf8",
        ),
      );
    };
    const assertRules = async (launch, marker, excluded) => {
      assert.ok(launch.directories.includes(launch.directory));
      const text = await readFile(join(launch.directory, "AGENTS.md"), "utf8");
      assert.ok(text.includes(marker));
      assert.ok(!text.includes(excluded));
      assert.ok(text.includes(`IORI_PORT=${launch.port}`));
      return text;
    };

    stage("親と子を別の配信フォルダーで起動する");
    const parentLaunch = await readLaunch(await parent.output("ACTOR_READY"));
    await assertRules(parentLaunch, parentText, childText);
    const { data } = await actorCommand(parent, "delegate", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Check rules",
      "--worktree",
      "parent",
      "--body",
      "Read the delegated request.",
    ]);
    const { child } = await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === data.child &&
        event.child.state === "running",
    );
    const worker = await client.terminal(child.terminalId);
    const firstLaunch = await readLaunch(await worker.output("ACTOR_READY"));
    assert.notEqual(firstLaunch.directory, parentLaunch.directory);
    await assertRules(firstLaunch, childText, parentText);
    assert.match(firstLaunch.prompt, /Open the file .*delegation-.*\.md/u);

    stage("子を停止し、同じ会話を別の配信フォルダーで再開する");
    await actorCommand(parent, "stop", ["stop", data.child]);
    await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === data.child &&
        event.child.state === "stopped",
    );
    const resumeEvents = await client.events();
    await resumeEvents.waitFor((event) => event.type === "snapshot");
    await actorCommand(parent, "resume", [
      "send",
      data.child,
      "--kind",
      "request",
      "--body",
      "Continue.",
    ]);
    await resumeEvents.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === data.child &&
        event.child.state === "running",
    );
    const resumedMarker = /AGY_RESUMED:(\d+)[\r\n]/u;
    const { output } = await client.terminalUntil(
      child.terminalId,
      ({ output }) => resumedMarker.test(output),
    );
    const resumed = await readLaunch(output, resumedMarker);
    assert.equal(resumed.resume, "session-before-resume");
    assert.notEqual(resumed.directory, firstLaunch.directory);
    await assertRules(resumed, childText, parentText);

    stage("親の引き継ぎで役割のルールと引き継ぎファイルを渡す");
    const handoff = await client.request("team.handoff", {
      conversationId: terminal.teamConversation,
      expectedTerminalId: terminal.id,
    });
    const next = await client.terminal(handoff.terminal.id);
    const nextLaunch = await readLaunch(await next.output("ACTOR_READY"));
    assert.notEqual(nextLaunch.directory, parentLaunch.directory);
    assert.notEqual(nextLaunch.directory, resumed.directory);
    await assertRules(nextLaunch, parentText, childText);
    assert.equal(
      nextLaunch.prompt,
      `Read ${join(nextLaunch.directory, "handoff.md")} and follow its instructions.`,
    );
    assert.ok(
      (
        await readFile(join(nextLaunch.directory, "handoff.md"), "utf8")
      ).includes("Check rules"),
    );

    stage("Host 再起動時に削除されたルールを同じ配信フォルダーへ復元する");
    await restart({
      whileStopped: async () => {
        await rm(join(nextLaunch.directory, "AGENTS.md"));
        await rm(join(resumed.directory, "AGENTS.md"));
      },
    });
    await assertRules(nextLaunch, parentText, childText);
    await assertRules(resumed, childText, parentText);
    assert.equal(
      execFileSync("git", ["-C", workspace, "status", "--porcelain"], {
        encoding: "utf8",
      }),
      "",
    );
    assert.deepEqual(await readdir(join(dataRoot, "home", ".gemini")), [
      "config",
    ]);
    assert.deepEqual(
      (await readdir(join(dataRoot, "home", ".gemini", "config"))).sort(),
      ["hooks.json", "hooks.json.iori-created"],
    );
  }));
