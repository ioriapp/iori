import assert from "node:assert/strict";
import test from "node:test";
import {
  ProtocolValidationError,
  isPortForwardFrame,
  isPortForwardPort,
  parsePortForwardRequest,
  parsePortForwardResponse,
} from "./index.ts";
import { parseHostInfo } from "./host-values.ts";

const hostInfo = {
  publicKey: "a".repeat(64),
  hostName: "dev-host",
  addresses: ["192.0.2.8:49171"],
};

test("HostInfoはポート転送の可否を真偽値だけから受け取る", () => {
  assert.equal(
    parseHostInfo({ ...hostInfo, portForwardingAvailable: true })
      .portForwardingAvailable,
    true,
  );
  assert.equal(
    parseHostInfo({ ...hostInfo, portForwardingAvailable: false })
      .portForwardingAvailable,
    false,
  );
  assert.equal(
    parseHostInfo({ ...hostInfo, portForwardingAvailable: undefined })
      .portForwardingAvailable,
    undefined,
  );
  assert.throws(
    () => parseHostInfo({ ...hostInfo, portForwardingAvailable: "true" }),
    ProtocolValidationError,
  );
});

test("ポート転送の先は1から65535の整数だけを受け付ける", () => {
  for (const port of [1, 80, 65_535]) {
    assert.deepEqual(parsePortForwardRequest({ kind: "port-forward", port }), {
      kind: "port-forward",
      port,
    });
    assert.equal(isPortForwardPort(port), true);
  }
  for (const port of [0, -1, 65_536, 1.5, "80", null, Number.NaN]) {
    assert.equal(isPortForwardPort(port), false);
    assert.throws(
      () => parsePortForwardRequest({ kind: "port-forward", port }),
      ProtocolValidationError,
    );
  }
  assert.throws(
    () => parsePortForwardRequest({ kind: "terminal", port: 80 }),
    ProtocolValidationError,
  );
});

test("ポート転送の応答は成功かエラー文だけを表す", () => {
  assert.deepEqual(parsePortForwardResponse({ ok: true }), { ok: true });
  assert.deepEqual(
    parsePortForwardResponse({ ok: false, error: "Invalid port." }),
    { ok: false, error: "Invalid port." },
  );
  for (const value of [
    { ok: false, error: "" },
    { ok: false, error: 1 },
    { ok: "yes" },
    null,
  ]) {
    assert.throws(
      () => parsePortForwardResponse(value),
      ProtocolValidationError,
    );
  }
});

test("最初のbistreamフレームの種類を判別する", () => {
  assert.equal(isPortForwardFrame({ kind: "port-forward", port: 80 }), true);
  assert.equal(isPortForwardFrame({ kind: "port-forward" }), true);
  assert.equal(isPortForwardFrame({ kind: "terminal" }), false);
  assert.equal(isPortForwardFrame(null), false);
  assert.equal(isPortForwardFrame([]), false);
  assert.equal(isPortForwardFrame("port-forward"), false);
});
