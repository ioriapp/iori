import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { storageRoot } from "./storage.ts";

for (const platform of ["darwin", "linux"] as const) {
  test(`storageRoot uses the ${platform} data directory and respects XDG_DATA_HOME`, (t) => {
    t.mock.property(process, "platform", platform);
    const original = process.env.XDG_DATA_HOME;
    t.after(() => {
      if (original === undefined) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = original;
    });
    delete process.env.XDG_DATA_HOME;
    assert.equal(
      storageRoot(),
      join(
        homedir(),
        platform === "darwin" ? "Library/Application Support" : ".local/share",
        "iori-host",
      ),
    );
    process.env.XDG_DATA_HOME = "/custom data";
    assert.equal(storageRoot(), join("/custom data", "iori-host"));
    process.env.XDG_DATA_HOME = "relative";
    assert.throws(storageRoot, /absolute path/u);
  });
}
