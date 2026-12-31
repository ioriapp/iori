import * as v from "valibot";
import { displayName, publicKey } from "./invite.ts";
import { releaseVersion } from "./maintenance.ts";
import {
  decoded,
  hasMethod,
  httpUrl,
  integer,
  method,
  nonNulText,
  paramsOf,
  schema,
  type Params,
  type Results,
} from "./primitives.ts";

const port = integer(1, 65535);
const text = v.pipe(nonNulText, v.maxLength(2048));
const id = v.pipe(nonNulText, v.maxLength(256));
const version = v.pipe(
  id,
  v.transform((value) => releaseVersion(value)),
);
const key = decoded((value) => publicKey(value, "publicKey"));
const publicUrl = v.pipe(
  httpUrl,
  v.check((value) => {
    const url = new URL(value);
    return url.pathname === "/" && !url.search && !url.hash;
  }),
);
const listenScope = v.picklist(["loopback", "all_ipv4"]);
const accessMode = v.picklist(["tailscale", "custom"]);
export type ListenScope = v.InferOutput<typeof listenScope>;
export type AccessMode = v.InferOutput<typeof accessMode>;

const host = v.strictObject({
  publicKey: key,
  hostName: decoded((value) => displayName(value, "hostName")),
});
// Display-only forwarding target strings from Tailscale Serve (may include https+insecure://, tcp://, etc.).
const ruleTarget = v.pipe(nonNulText, v.maxLength(2048));
// Serve can return a bare local address for a proxy target.
const proxyTarget = v.pipe(
  text,
  v.check((value) =>
    v.is(httpUrl, value.includes("://") ? value : "http://" + value),
  ),
);
const rule = {
  httpsPort: port,
  funnel: v.boolean(),
  persistence: v.picklist(["background", "service", "foreground"]),
};
const tailscale = v.strictObject({
  ipv4Addresses: v.optional(v.array(v.pipe(v.string(), v.ipv4()))),
  foregroundOnlyOnTarget: v.optional(v.boolean()),
  installed: v.boolean(),
  loggedIn: v.boolean(),
  backendState: v.optional(text),
  dnsName: v.optional(text),
  magicDnsEnabled: v.optional(v.boolean()),
  httpsAvailable: v.optional(v.boolean()),
  statusReadError: v.optional(v.boolean()),
  serveReadError: v.optional(v.boolean()),
  existingRules: v.array(
    v.strictObject({
      ...rule,
      host: text,
      path: text,
      // Display-only handler target (may be empty, https+insecure://, tcp://, etc.).
      target: v.union([v.literal(""), ruleTarget]),
    }),
  ),
  otherHttpsServicesOnHost: v.boolean(),
  funnelOnTarget: v.boolean(),
  suggestedLocalPort: port,
  matchedRule: v.optional(
    v.strictObject({ ...rule, publicUrl, target: proxyTarget }),
  ),
  recommendedHttpsPort: port,
  recommendedCommand: v.optional(text),
  removeCommand: v.optional(text),
});
export const webUiSummary = v.strictObject({
  installed: v.boolean(),
  running: v.boolean(),
  version: v.optional(version),
  publicUrl: v.optional(publicUrl),
});
const status = v.strictObject({
  ...webUiSummary.entries,
  listen: v.optional(text),
  bootId: v.optional(id),
  webPublicKey: v.optional(key),
  controlError: v.optional(v.boolean()),
  hosts: v.array(host),
  coLocatedHost: v.optional(host),
  coLocatedHostAdded: v.optional(v.boolean()),
  linger: v.optional(v.picklist(["enabled", "disabled", "unknown"])),
  lingerCommand: v.optional(text),
  tailscale: v.optional(tailscale),
});
const invite = v.strictObject({
  id,
  code: text,
  inviteUrl: httpUrl,
  expiresAt: integer(0),
});
const browser = v.strictObject({
  id,
  name: text,
  createdAt: integer(0),
  lastUsedAt: integer(0),
});
const inviteStatus = v.strictObject({
  status: v.picklist(["pending", "registered", "expired", "cancelled"]),
  browser: v.optional(browser),
});
export type WebUiHost = v.InferOutput<typeof host>;
export type WebUiStatus = v.InferOutput<typeof status>;
export type WebUiTailscaleStatus = v.InferOutput<typeof tailscale>;
export type WebUiInvite = v.InferOutput<typeof invite>;
export type WebUiInviteStatus = v.InferOutput<typeof inviteStatus>;
export type WebUiBrowser = v.InferOutput<typeof browser>;

const empty = v.pipe(
  v.unknown(),
  v.check((value) => !Array.isArray(value)),
  v.strictObject({}),
  v.transform((): Record<string, never> => ({})),
);
const byId = v.strictObject({ id });
const address = { publicUrl, listenScope, accessMode };
const statusResult = schema(status);
export const webUiMethods = {
  "webUi.status": method(empty, statusResult),
  "webUi.tailscale.status": method(empty, schema(tailscale)),
  "webUi.setup": method(
    v.strictObject({
      ...address,
      localPort: port,
      addCoLocatedHost: v.optional(v.boolean()),
      version: v.optional(version),
    }),
    statusResult,
  ),
  "webUi.changeUrl": method(
    v.strictObject({ ...address, localPort: v.optional(port) }),
    statusResult,
  ),
  "webUi.start": method(empty, statusResult),
  "webUi.stop": method(empty, statusResult),
  "webUi.restart": method(empty, statusResult),
  "webUi.update": method(
    v.strictObject({ version: v.optional(version) }),
    statusResult,
  ),
  "webUi.uninstall": method(
    v.strictObject({ deleteData: v.boolean() }),
    schema(v.strictObject({ removeCommand: v.optional(text) })),
  ),
  "webUi.host.add": method(
    v.strictObject({ expectedPublicKey: v.optional(key) }),
    statusResult,
  ),
  "webUi.invite.create": method(empty, schema(invite)),
  "webUi.invite.status": method(byId, schema(inviteStatus)),
  "webUi.invite.cancel": method(
    byId,
    schema(v.strictObject({ cancelled: v.boolean() })),
  ),
  "webUi.browsers.list": method(
    empty,
    schema(v.strictObject({ browsers: v.array(browser) })),
  ),
  "webUi.browsers.revoke": method(byId, schema(empty)),
};
export type WebUiMethod = keyof typeof webUiMethods;
export type WebUiParams = Params<typeof webUiMethods>;
export type WebUiResults = Results<typeof webUiMethods>;

export function isWebUiMethod(value: unknown): value is WebUiMethod {
  return hasMethod(webUiMethods, value);
}
export function parseWebUiParams<M extends WebUiMethod>(
  method: M,
  value: unknown,
): WebUiParams[M] {
  return paramsOf<WebUiParams, M>(webUiMethods, method, value);
}
