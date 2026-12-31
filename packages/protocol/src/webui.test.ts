import assert from "node:assert/strict";
import test from "node:test";
import {
  parseRequest,
  parseWebUiParams,
  isWebUiMethod,
  parseResponse,
  ProtocolValidationError,
  type WebUiMethod,
  type WebUiParams,
  type WebUiResults,
} from "./index.ts";

const address = {
  publicUrl: "https://pc.example",
  listenScope: "loopback",
  accessMode: "tailscale",
} as const;
const setup = {
  ...address,
  localPort: 8787,
  addCoLocatedHost: true,
  version: "1.2.3",
};
const host = { publicKey: "a".repeat(64), hostName: "PC" };
const rule = {
  httpsPort: 443,
  funnel: false,
  persistence: "background",
  target: "http://127.0.0.1:8787",
} as const;
const tailscale = {
  ipv4Addresses: ["192.168.1.1"],
  installed: true,
  loggedIn: true,
  existingRules: [{ ...rule, host: "pc.example", path: "/" }],
  otherHttpsServicesOnHost: false,
  funnelOnTarget: false,
  suggestedLocalPort: 8787,
  matchedRule: { ...rule, publicUrl: address.publicUrl },
  recommendedHttpsPort: 443,
};
const status = {
  installed: true,
  running: true,
  version: setup.version,
  publicUrl: address.publicUrl,
  listen: "127.0.0.1:8787",
  bootId: "boot",
  webPublicKey: "b".repeat(64),
  hosts: [host],
  coLocatedHost: host,
  coLocatedHostAdded: true,
  linger: "enabled" as const,
  tailscale,
};
const browser = { id: "phone", name: "Phone", createdAt: 100, lastUsedAt: 120 };
const invite = {
  id: "invite",
  code: "code",
  inviteUrl: address.publicUrl + "/#invite=code",
  expiresAt: 150,
};
function request(method: WebUiMethod, params: unknown) {
  return parseRequest({ kind: "request", operationId: "web", method, params })
    .params;
}
test("WebUIの導入からブラウザ登録・解除とアンインストールまで要求と応答を解析する", () => {
  const examples: { [M in WebUiMethod]: [WebUiParams[M], WebUiResults[M]] } = {
    "webUi.status": [{}, { installed: false, running: false, hosts: [] }],
    "webUi.tailscale.status": [{}, tailscale],
    "webUi.setup": [setup, status],
    "webUi.changeUrl": [
      {
        ...address,
        publicUrl: "http://pc.example",
        listenScope: "all_ipv4",
        accessMode: "custom",
      },
      status,
    ],
    "webUi.start": [{}, status],
    "webUi.stop": [{}, { ...status, running: false }],
    "webUi.restart": [{}, status],
    "webUi.update": [{}, status],
    "webUi.uninstall": [
      { deleteData: false },
      { removeCommand: "tailscale serve off" },
    ],
    "webUi.host.add": [{ expectedPublicKey: host.publicKey }, status],
    "webUi.invite.create": [{}, invite],
    "webUi.invite.status": [
      { id: invite.id },
      { status: "registered", browser },
    ],
    "webUi.invite.cancel": [{ id: invite.id }, { cancelled: true }],
    "webUi.browsers.list": [{}, { browsers: [browser] }],
    "webUi.browsers.revoke": [{ id: browser.id }, {}],
  };
  for (const method of Object.keys(examples) as WebUiMethod[]) {
    const [params, result] = examples[method];
    assert.ok(isWebUiMethod(method));
    assert.deepEqual(parseWebUiParams(method, params), params);
    assert.deepEqual(request(method, params), params);
    const response = { ok: true, result };
    assert.deepEqual(parseResponse(method, response), response);
  }
});

test("Tailscaleの既存の転送先にhttps+insecureが含まれていても一覧を取得できる", () => {
  const result = {
    ...tailscale,
    existingRules: [
      ...tailscale.existingRules,
      {
        ...rule,
        host: "pc.example",
        path: "/admin",
        target: "https+insecure://localhost:8006",
      },
    ],
  };
  assert.deepEqual(
    parseResponse("webUi.tailscale.status", { ok: true, result }),
    { ok: true, result },
  );
});

test("WebUIの要求は不正な接続先・ポート・操作引数・SSHの指定を拒否する", () => {
  for (const localPort of [1, 65535])
    assert.deepEqual(request("webUi.setup", { ...setup, localPort }), {
      ...setup,
      localPort,
    });
  const invalid: [WebUiMethod, unknown][] = [
    ["webUi.status", { sshDestination: "pc" }],
    ["webUi.uninstall", {}],
    ["webUi.invite.cancel", { id: "" }],
    ["webUi.browsers.revoke", { id: "a".repeat(257) }],
    ["webUi.host.add", { expectedPublicKey: "invalid" }],
    ["webUi.update", { version: "latest" }],
  ];
  for (const patch of [
    { publicUrl: "file:///tmp" },
    { publicUrl: "https:pc" },
    { publicUrl: "https://user:pass@pc" },
    { publicUrl: "https://pc/" + "a".repeat(2048) },
    { listenScope: "any" },
    { accessMode: "ssh" },
    { localPort: 0 },
    { localPort: 65536 },
    { localPort: 1.5 },
    { localPort: "80" },
  ]) {
    invalid.push(
      ["webUi.setup", { ...setup, ...patch }],
      ["webUi.changeUrl", { ...address, ...patch }],
    );
  }
  for (const [method, params] of invalid)
    assert.throws(() => request(method, params), ProtocolValidationError);
});
test("WebUIの応答は入れ子のHost・転送設定・招待・登録済みブラウザも検証する", () => {
  const invalid: [WebUiMethod, unknown][] = [
    ["webUi.status", { ...status, hosts: [{ ...host, publicKey: "invalid" }] }],
    [
      "webUi.status",
      { ...status, tailscale: { ...tailscale, recommendedHttpsPort: 0 } },
    ],
    ["webUi.status", { ...status, webPublicKey: "" }],
    [
      "webUi.tailscale.status",
      {
        ...tailscale,
        existingRules: [
          { ...tailscale.existingRules[0], persistence: "never" },
        ],
      },
    ],
    ["webUi.invite.create", { ...invite, inviteUrl: "javascript:alert(1)" }],
    ["webUi.invite.status", { status: "unknown" }],
    ["webUi.browsers.list", { browsers: [{ ...browser, lastUsedAt: -1 }] }],
    ["webUi.browsers.revoke", { cancelled: true }],
    ["webUi.browsers.revoke", []],
  ];
  for (const [method, result] of invalid)
    assert.throws(
      () => parseResponse(method, { ok: true, result }),
      ProtocolValidationError,
    );
});
