import test from "node:test";
import assert from "node:assert/strict";
import { linuxFailure } from "./diagnostics.ts";
test("Linux sandbox failures distinguish root and AppArmor", () => {
  for (const [text, reason] of [
    ["Running as root without --no-sandbox is not supported", "root"],
    ["No usable sandbox!", "apparmor"],
    ["zygote_host_impl_linux.cc", "apparmor"],
  ]) {
    const failure = linuxFailure(text, "", "");
    assert.equal(failure.kind, "sandbox_unavailable");
    assert.equal(failure.canAllowNoSandbox, true);
    assert.equal(failure.sandboxReason, reason);
  }
});
test("Ubuntu 24.04 library suggestions use the t64 packages", () => {
  const failure = linuxFailure(
    "",
    "\tlibasound.so.2 => not found\n\tlibnss3.so => not found\n\tlibc.so.6 => /lib/libc.so.6",
    'ID=ubuntu\nVERSION_ID="24.04"',
  );
  assert.equal(failure.kind, "missing_libraries");
  assert.deepEqual(failure.missingLibraries, ["libasound.so.2", "libnss3.so"]);
  assert.equal(
    failure.suggestedCommand,
    "sudo apt install libasound2t64 libnss3",
  );
});
