import assert from "node:assert/strict";
import test from "node:test";
import { hasUnclosedQuote, stripBashComments } from "./cli-arguments.ts";

test("Bash のコメントを行末まで除き、引数の一部の # は維持する", () => {
  const args = '--profile dev#1 \'#2\' "#3" \\#4 dev\\ #5 "${PROFILE}"';
  const source = args + " # user's profile\n--name keep # note";
  for (const shell of ["bash", "git-bash"])
    assert.equal(stripBashComments(source, shell), args + " \n--name keep ");
  assert.equal(stripBashComments(source, "cmd"), source);
});

test("Bashの起動引数では単語先頭のコメント内だけ引用符を無視する", () => {
  for (const shell of ["bash", "git-bash"]) {
    assert.equal(
      hasUnclosedQuote("--profile dev # user's profile", shell),
      false,
    );
    assert.equal(hasUnclosedQuote("# user's profile\n--x 'open", shell), true);
    assert.equal(hasUnclosedQuote("--profile dev#user's", shell), true);
    assert.equal(hasUnclosedQuote("--profile dev\\ #user's", shell), true);
    assert.equal(hasUnclosedQuote('--profile "#dev', shell), true);
    assert.equal(hasUnclosedQuote("--profile \\#user's", shell), true);
  }
});
