import assert from "node:assert/strict";
import test from "node:test";
import { runHostTest } from "../../verification/host/process.mjs";
import { registerScriptedCli } from "../../verification/host/scripted-definition.mjs";

test("出力の繰り返しは通知をオンにしたときだけ検出し、入力後は次の繰り返しを新しく通知する", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, stage }) => {
      const cliId = await registerScriptedCli(client, dataRoot);
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      const { terminal } = await client.request("cli.launch", {
        cliId,
        cwd: dataRoot,
      });
      const pty = await client.terminal(terminal.id);
      await pty.output("ACTOR_READY");
      const repeat = (id) =>
        pty.input(
          JSON.stringify({ id, hook: "UserPromptSubmit", repeatOutput: true }) +
            "\r",
        );
      const notifications = (repeatedOutput) =>
        client.request("notifications.push.set", {
          language: "en",
          waiting: false,
          done: false,
          repeatedOutput,
        });
      const status = async () => {
        const { terminals } = await client.request("terminal.list");
        return terminals.find((item) => item.id === terminal.id).cliStatus;
      };
      const nextRepetition = async (after) => {
        const event = await events.waitFor(
          (event) =>
            event.type === "terminal.updated" &&
            event.terminal.id === terminal.id &&
            event.terminal.cliStatus?.repeatingSince > after,
        );
        assert.equal(event.terminal.cliStatus.state, "active");
        return event.terminal.cliStatus.repeatingSince;
      };

      stage("既定では同じ出力が続いても通知しない");
      await repeat("first");
      // Allow multiple samples of a full screen, synchronized by PTY output.
      await pty.output(/(?:Retrying the same operation.*?){16}/su);
      const initial = await status();
      assert.equal(initial.state, "active");
      assert.equal(initial.repeatingSince, undefined);

      stage("通知をオンにしても実行を中断せず、CLIに入力を送らない");
      await notifications(true);
      const first = await nextRepetition(0);
      const before = pty.values.at(-1).output;
      const { output } = await pty.waitFor(({ output }) =>
        output.slice(before.length).includes("Retrying the same operation"),
      );
      assert.doesNotMatch(output, /ACTOR_REPEAT_INPUT:/u);

      stage("ユーザーの入力で解除し、次の繰り返しを通知する");
      await pty.input("continue\r");
      await pty.output('ACTOR_REPEAT_INPUT:"continue');
      assert.equal((await status()).repeatingSince, undefined);
      await repeat("second");
      await nextRepetition(first);

      stage("全デバイスで通知をオフにすると直ちに解除する");
      await notifications(false);
      assert.equal((await status()).repeatingSince, undefined);
    },
    { environment: { IORI_TEST_REPEATED_OUTPUT_POLL_MS: "200" } },
  ));
