import { externalEditorStore } from "./external-editor/store.ts";
import {
  hostReconnectPaused,
  loadHostRemovals,
  saveHostRemoval,
  type HostRemoval,
} from "./updates/host-lifecycle.ts";
import {
  eventSchema,
  parseResult,
  responseSchema,
  type Device,
  type Event as HostEvent,
  type ForgeReadFailure,
  type Worktree,
  type Invite,
  type RelaySettings,
  type RequestByMethod,
  type RequestMethod,
  type RequestParamsByMethod,
  type ResultByMethod,
  type Snippet,
  type SnippetParams,
  type Request,
} from "@iori/protocol";
import { native, type InitialState, type HostInfo } from "./native.ts";
import { randomUuid } from "./random-uuid.ts";
import { stopPortForwards } from "./port-forward.ts";
import { webSessionProblem } from "./web-session.ts";
import { webNotifications } from "./web-push.ts";
import { clearCachedWorkspaceCatalog } from "./workspace/workspace-cache.ts";
import { CliListStore } from "./cli-list.ts";
import {
  SharedList,
  teamLists,
  automationLists,
} from "./teams/teams-list-cache.ts";

export type HostResponse<T> =
  | { ok: true; result: T }
  | {
      ok: false;
      error: { code: string; message?: string; forge?: ForgeReadFailure };
    }
  | undefined;
export type HostConnectionPhase =
  "connecting" | "connected" | "reconnecting" | "disconnected" | "revoked";
export type HostConnectionReason = "offline" | "timeout" | "revoked" | "failed";
export type HostSnapshot = Extract<HostEvent, { type: "snapshot" }>;

function failureReason(error: unknown): HostConnectionReason {
  if (globalThis.navigator?.onLine === false || error === "offline")
    return "offline";
  const message = error instanceof Error ? error.message : error;
  return typeof message === "string" &&
    /\b(?:timeout|timed out)\b/iu.test(message)
    ? "timeout"
    : "failed";
}

function mergeAddresses(...groups: string[][]) {
  return [
    ...new Set(
      groups
        .flat()
        .map((address) => address.trim())
        .filter(Boolean),
    ),
  ];
}

function withHostName(
  host: HostInfo,
  names: Pick<HostInfo, "hostName" | "defaultHostName" | "customHostName">,
): HostInfo {
  return {
    ...host,
    hostName: names.hostName,
    defaultHostName: names.defaultHostName,
    customHostName: names.customHostName,
  };
}

function withRegisteredDevice(devices: Device[], device: Device) {
  const index = devices.findIndex(
    (item) => item.publicKey === device.publicKey,
  );
  if (index === -1) return [...devices, device];
  const updated = [...devices];
  updated[index] = device;
  return updated;
}

export type ConnectionState = {
  initial?: InitialState;
  localHostKey?: string;
  host?: HostInfo;
  /** Hosts whose connection is currently established, for per-Host marks. */
  connectedHosts: string[];
  hostConnectionPhase: Record<string, HostConnectionPhase>;
  hostConnectionReason: Record<string, HostConnectionReason | undefined>;
  routes: Record<string, "direct" | "relay" | null>;
  removals: Record<string, HostRemoval>;
  observedHosts: Record<string, HostInfo>;
  connectionId?: string;
  connected: boolean;
  foreground: boolean;
  revoked: boolean;
  devices: Device[];
  disconnectedAt?: number;
  invitation?: Invite;
  invitationStatus?: "expired" | "invalidated";
  invitedDevice?: Device;
  registrationReadHostKey?: string;
  error?: string;
  storageError: boolean;
};

type HostConnection = {
  host: HostInfo;
  hostNameEventSeq: number;
  connectionId?: string;
  promise?: Promise<string>;
  ready?: Promise<string>;
  connected: boolean;
  revoked: boolean;
  devices: Device[];
  disconnectedAt?: number;
  retry?: ReturnType<typeof setTimeout>;
  backoff: number;
  events?: {
    id: string;
    snapshot?: { resolve(): void; reject(error: unknown): void };
  };
  disconnecting?: Promise<void>;
  snapshot?: HostSnapshot;
  earlyWorktrees?: Map<string, Worktree[]>;
  // In memory only. Disconnecting preserves the last list, revocation does not.
  snippets?: {
    snippets: Snippet[];
    loading?: boolean;
    error?: string;
    unsupported?: boolean;
    stale?: boolean;
  };
  clis?: CliListStore;
  teams?: SharedList<ResultByMethod["teams.list"]>;
  automations?: SharedList<ResultByMethod["automation.list"]>;
};

const errorCopy: Record<string, string> = {
  invalid_request: "The Host could not read this request. Retry.",
  invite_rejected:
    "This invitation cannot be used. Create a new invitation on the Host.",
  internal_error: "The Host could not complete this operation. Retry.",
  host_uninstalling: "iori Host is being uninstalled. Wait for it to finish.",
};

export class ConnectionController {
  private state: ConnectionState = {
    connectedHosts: [],
    hostConnectionPhase: {},
    hostConnectionReason: {},
    routes: {},
    removals: {},
    observedHosts: {},
    connected: false,
    foreground: true,
    revoked: false,
    devices: [],
    storageError: false,
  };
  private listeners = new Set<() => void>();
  private initialized?: Promise<void>;
  private forgottenHosts: string[] = [];
  private reconnecting?: Promise<void>;
  private pairingHost?: string;
  private eventStops: (() => void)[] = [];
  private hostEventListeners = new Set<
    (hostKey: string, event: HostEvent) => void
  >();
  private foreground = true;
  private backgroundConnection = false;
  setBackgroundConnection = (enabled: boolean) => {
    this.backgroundConnection = enabled;
    if (enabled)
      for (const record of this.connections.values())
        if (!record.connected && !record.ready)
          this.scheduleHostReconnect(record.host.publicKey);
    if (!enabled && !this.foreground) this.setForeground(false);
  };
  private connection?: { hostKey: string; promise: Promise<string> };
  private connections = new Map<string, HostConnection>();
  private connectionHosts = new Map<string, string>();
  private invitationOperationId?: string;
  private pendingInvitationOperationId?: string;
  private pendingInvitationStatus?: "expired" | "invalidated";
  private pairOperation?: { secret: string; id: string };
  private pendingHost?: HostInfo;
  private pendingHostSelected = false;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.state;
  private setPhase(
    key: string,
    phase: HostConnectionPhase,
    reason?: HostConnectionReason,
  ) {
    if (
      this.state.hostConnectionPhase[key] === phase &&
      this.state.hostConnectionReason[key] === reason
    )
      return;
    this.update({
      hostConnectionPhase: { ...this.state.hostConnectionPhase, [key]: phase },
      hostConnectionReason: {
        ...this.state.hostConnectionReason,
        [key]: reason,
      },
    });
  }
  private setConnected(record: HostConnection, value: boolean) {
    const key = record.host.publicKey;
    if (record.connected && !value) record.disconnectedAt = Date.now();
    if (value) record.disconnectedAt = undefined;
    record.connected = value;
    if (!value) {
      record.snapshot = undefined;
      record.earlyWorktrees = undefined;
      record.clis?.disconnect();
      if (record.revoked || this.connections.get(key) !== record) {
        record.clis = undefined;
        record.snippets = undefined;
      } else if (record.snippets) {
        record.snippets = { snippets: record.snippets.snippets, stale: true };
      }
      record.teams?.invalidate();
      record.automations?.invalidate();
    }
    if (this.connections.get(key) !== record) return;
    let phase: HostConnectionPhase;
    if (value) phase = "connected";
    else if (record.revoked) phase = "revoked";
    else if (!this.canReconnect() || hostReconnectPaused(key))
      phase = "disconnected";
    else
      phase =
        record.disconnectedAt || record.ready ? "reconnecting" : "connecting";
    this.update({
      hostConnectionPhase: { ...this.state.hostConnectionPhase, [key]: phase },
      hostConnectionReason: {
        ...this.state.hostConnectionReason,
        [key]: record.revoked ? "revoked" : undefined,
      },
      connectedHosts: value
        ? this.state.connectedHosts.includes(key)
          ? this.state.connectedHosts
          : [...this.state.connectedHosts, key]
        : this.state.connectedHosts.filter((item) => item !== key),
    });
  }
  private update(patch: Partial<ConnectionState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  private observeHost(record: HostConnection, host: HostInfo) {
    record.host = host;
    const { initial, observedHosts } = this.state;
    const key = host.publicKey;
    this.update({
      observedHosts: { ...observedHosts, [key]: host },
      ...(this.state.host?.publicKey === key && { host }),
      initial: initial && {
        ...initial,
        hosts: initial.hosts.map((item) =>
          item.publicKey === key ? host : item,
        ),
      },
    });
    void this.saveHost(host);
  }
  private refreshLocalHostKey() {
    const initial = this.state.initial;
    if (!initial || initial.mobile || !initial.canSetupHost) return;
    void native
      .hostSetupStatus()
      .catch(() => null)
      .then((status) => {
        if (status?.host?.publicKey)
          this.update({ localHostKey: status.host.publicKey });
        else if (status !== null && !status.installed)
          this.update({ localHostKey: undefined });
      });
  }
  initialize = () => {
    if (this.initialized) return this.initialized;
    if (this.state.error) this.clearError();
    this.initialized = this.start().then(() => {
      this.refreshLocalHostKey();
    });
    return this.initialized;
  };
  private async start() {
    try {
      this.eventStops.push(
        await native.onStream(({ connectionId, subscriptionId, json }) => {
          const hostKey = this.connectionHosts.get(connectionId);
          if (!hostKey) return;
          const record = this.connections.get(hostKey);
          // Files and Git own their watch subscriptions on the same connection.
          if (
            record?.connectionId !== connectionId ||
            record.events?.id !== subscriptionId
          )
            return;
          const subscription = record.events;
          try {
            const frame: unknown = JSON.parse(json);
            // The Host can reject a subscription with a regular RPC response.
            if (
              subscription.snapshot &&
              typeof frame === "object" &&
              frame !== null &&
              "ok" in frame &&
              frame.ok === false
            ) {
              const response = responseSchema.parse(frame);
              if (!response.ok && response.error.code === "not_registered")
                this.revoked(record);
              else this.endEvents(record);
              return;
            }
            const event = eventSchema.parse(frame);
            if (subscription.snapshot && event?.type !== "snapshot")
              return this.endEvents(record, true);
            if (!event) return;
            if (event.type === "snapshot") {
              record.snapshot = event;
              record.clis = new CliListStore(
                hostKey,
                (refreshUsage) =>
                  this.sendRequest(
                    connectionId,
                    "cli.list",
                    refreshUsage ? { refreshUsage: true } : {},
                  ),
                record.clis?.getSnapshot().list,
              );
              record.teams = new SharedList();
              record.automations = new SharedList();
            } else {
              record.clis?.change(event);
              if (event.type === "snippets.changed")
                void this.reloadSnippets(hostKey);
              if (event.type === "automation.changed") {
                record.automations?.invalidate();
                automationLists.refresh(hostKey);
              }
              // Before the workspace mounts, don't replay a superseded list.
              if (record.snapshot && event.type === "folders.changed")
                record.snapshot = { ...record.snapshot, folders: undefined };
              if (record.snapshot && event.type === "worktrees.changed") {
                record.earlyWorktrees ??= new Map();
                record.earlyWorktrees.set(
                  event.repositoryPath,
                  event.worktrees,
                );
              }
              if (
                record.snapshot &&
                (event.type === "terminal.created" ||
                  event.type === "terminal.updated" ||
                  event.type === "terminal.closed" ||
                  event.type === "team.handedOff")
              )
                record.snapshot = { ...record.snapshot, terminals: undefined };
            }
            for (const listener of this.hostEventListeners) {
              try {
                listener(hostKey, event);
              } catch {
                /* One receiver owns its exception. */
              }
            }
            if (event.type === "snapshot") {
              if (!this.state.localHostKey) this.refreshLocalHostKey();
              record.hostNameEventSeq++;
              const knownHost = record.host;
              const host: HostInfo = {
                ...knownHost,
                ...event.host,
                defaultHostName: event.host.defaultHostName,
                customHostName: event.host.customHostName,
                relay: event.host.relay,
                connectionScope: event.host.connectionScope,
                publicKey: hostKey,
                addresses:
                  event.host.connectionScope === "loopback"
                    ? event.host.addresses
                    : mergeAddresses(knownHost.addresses, event.host.addresses),
              };
              this.observeHost(record, host);
              record.devices = event.devices;
              record.revoked = false;
              this.setConnected(record, true);
              teamLists.refresh(hostKey);
              automationLists.refresh(hostKey);
              record.backoff = 1000;
              if (this.state.host?.publicKey === hostKey)
                this.update({
                  devices: event.devices,
                  connected: true,
                  revoked: false,
                  disconnectedAt: undefined,
                  error: undefined,
                });
              subscription.snapshot?.resolve();
              subscription.snapshot = undefined;
            } else if (event.type === "host.name") {
              record.hostNameEventSeq++;
              this.observeHost(record, withHostName(record.host, event));
            } else if (event.type === "host.relay") {
              const host = { ...record.host, relay: event.relay };
              record.host = host;
              if (this.state.host?.publicKey === hostKey) this.update({ host });
              void this.saveHost(host);
            } else if (event.type === "device.registered") {
              const devices = withRegisteredDevice(
                record.devices,
                event.device,
              );
              record.devices = devices;
              if (this.state.host?.publicKey === hostKey)
                this.update({
                  devices,
                  ...(event.inviteOperationId === this.invitationOperationId
                    ? { invitedDevice: event.device }
                    : {}),
                });
              else if (event.device.publicKey === this.state.initial?.publicKey)
                this.update({});
            } else if (event.type === "device.revoked") {
              const devices = record.devices.filter(
                (d) => d.publicKey !== event.publicKey,
              );
              record.devices = devices;
              if (this.state.host?.publicKey === hostKey)
                this.update({ devices });
              if (event.publicKey === this.state.initial?.publicKey)
                this.revoked(record);
            } else if (event.type === "invite.status") {
              if (this.state.host?.publicKey !== hostKey) return;
              if (event.operationId === this.invitationOperationId)
                this.update({ invitationStatus: event.status });
              else if (event.operationId === this.pendingInvitationOperationId)
                this.pendingInvitationStatus = event.status;
            } else if (event.type === "host.addresses") {
              const host = {
                ...record.host,
                publicKey: hostKey,
                addresses: mergeAddresses(
                  record.host.addresses,
                  event.addresses,
                ),
              };
              record.host = host;
              if (this.state.host?.publicKey === hostKey) this.update({ host });
              void this.saveHost(host);
            }
          } catch {
            // A broken first snapshot cannot establish readiness. After that
            // discard only the malformed event and keep the stream usable.
            if (subscription.snapshot) this.endEvents(record, true);
          }
        }),
      );
      this.eventStops.push(
        await native.onConnectionRoute(({ hostKey, connectionId, route }) => {
          const record = this.connections.get(hostKey);
          if (record?.connectionId && record.connectionId !== connectionId)
            return;
          this.update({ routes: { ...this.state.routes, [hostKey]: route } });
        }),
      );
      this.eventStops.push(
        await native.onDisconnected(({ connectionId, reason }) => {
          const hostKey = this.connectionHosts.get(connectionId);
          if (!hostKey) return;
          const record = this.connections.get(hostKey);
          if (record?.connectionId !== connectionId) return;
          if (reason === "not_registered") return this.revoked(record, false);
          this.disconnected(record, false, reason);
        }),
      );
      this.eventStops.push(
        await native.onSubscriptionEnded(({ connectionId, subscriptionId }) => {
          const hostKey = this.connectionHosts.get(connectionId);
          if (!hostKey) return;
          const record = this.connections.get(hostKey);
          if (
            record?.connectionId !== connectionId ||
            record.events?.id !== subscriptionId
          )
            return;
          this.endEvents(record);
          this.setConnected(record, false);
          if (this.state.host?.publicKey === hostKey && !this.state.revoked)
            this.update({
              connected: false,
              disconnectedAt: record.disconnectedAt,
            });
          this.scheduleHostReconnect(hostKey, failureReason("closed"));
        }),
      );
      this.eventStops.push(
        await native.onForeground((foreground) =>
          this.setForeground(foreground),
        ),
      );
      const [removals, forgotten, initial] = await Promise.all([
        loadHostRemovals(),
        native.loadView<string[]>("forgotten-hosts"),
        native.initial(),
      ]);
      this.forgottenHosts = forgotten ?? [];
      initial.hosts = this.visibleHosts(initial.hosts);
      for (const host of initial.hosts) this.recordFor(host);
      this.update({ removals, initial, error: undefined });
      const activeHostKey = initial.activeHostKey;
      const host =
        initial.hosts.find((host) => host.publicKey === activeHostKey) ??
        initial.hosts[0];
      if (host) {
        this.recordFor(host);
        this.update({
          host,
          disconnectedAt: this.recordFor(host).disconnectedAt,
        });
        this.setForeground(this.foreground);
      }
    } catch (error) {
      this.update({
        error:
          typeof error === "string" &&
          [
            "Cannot store iori's key in the system keyring (Secret Service). Turn on a keyring such as GNOME Keyring or KWallet, then open iori again.",
            "Unlocking the keyring was cancelled. You can try again.",
            "Cannot read iori's key from the system keyring.",
            "Cannot read iori's key on this device.",
            "Cannot read iori's key from the macOS Keychain.",
            "Cannot access the macOS Keychain. You can try again.",
            "Keychain access was cancelled. You can try again.",
          ].includes(error)
            ? error
            : "Could not load this device’s key and registrations. Retry.",
      });
      for (const stop of this.eventStops) stop();
      this.eventStops = [];
      this.initialized = undefined;
    }
  }
  private visibleHosts(hosts: HostInfo[]) {
    return hosts.filter(
      (host) => !this.forgottenHosts.includes(host.publicKey),
    );
  }
  async refreshHosts() {
    const saved = await native.initial();
    const { initial } = this.state;
    if (!initial) return;
    const hosts = this.visibleHosts(saved.hosts).map((host) => {
      const observed = this.state.observedHosts[host.publicKey];
      return observed ? withHostName(host, observed) : host;
    });
    const removed = initial.hosts.filter(
      (host) => !hosts.some((item) => item.publicKey === host.publicKey),
    );
    const cleared = removed.map((host) => this.dropHost(host.publicKey));
    // Other browsers share the registrations, but not the active Host.
    for (const host of hosts) {
      if (this.connections.has(host.publicKey)) continue;
      this.recordFor(host);
      void this.reconnectHost(host.publicKey).catch(() => undefined);
    }
    this.update({ initial: { ...initial, hosts } });
    if (removed.length && !this.state.host && hosts[0])
      await this.selectHost(hosts[0].publicKey);
    await Promise.all(cleared);
  }
  registeredHost(invite: Invite) {
    if (this.isRevoked(invite.hostKey)) return;
    return this.state.initial?.hosts.find(
      (host) => host.publicKey === invite.hostKey,
    );
  }
  registeredDeviceName(hostKey: string) {
    const publicKey = this.state.initial?.publicKey;
    return this.connections
      .get(hostKey)
      ?.devices.find((device) => device.publicKey === publicKey)?.name;
  }
  clearError = () => this.update({ error: undefined });
  async setRemoval(key: string, value: HostRemoval) {
    await saveHostRemoval(key, value).catch((error) => {
      this.update({ storageError: true });
      throw error;
    });
    const record = this.connections.get(key);
    if (record?.retry) clearTimeout(record.retry);
    if (record) record.retry = undefined;
    if (record && !record.connected && !record.revoked)
      this.setPhase(key, "disconnected");
    this.update({ removals: { ...this.state.removals, [key]: value } });
  }
  async clearRemoval(key: string) {
    await saveHostRemoval(key).catch((error) => {
      this.update({ storageError: true });
      throw error;
    });
    const removals = { ...this.state.removals };
    delete removals[key];
    this.update({ removals });
  }
  async forgetHost(key: string) {
    if (
      !native.isProductWeb &&
      this.state.connectedHosts.includes(key) &&
      this.state.observedHosts[key]?.pushNotifications
    )
      await this.requestHost(key, "notifications.push.set", {
        language: "en",
        waiting: false,
        done: false,
        repeatedOutput: false,
      }).catch(() => {});
    if (!this.forgottenHosts.includes(key)) {
      this.forgottenHosts = [...this.forgottenHosts, key];
      await native
        .saveView("forgotten-hosts", this.forgottenHosts)
        .catch((error) => {
          this.forgottenHosts = this.forgottenHosts.filter(
            (item) => item !== key,
          );
          this.update({ storageError: true });
          throw error;
        });
    }
    const active = this.state.host?.publicKey === key;
    await this.dropHost(key);
    const first = this.state.initial?.hosts[0];
    if (active && !this.state.host && first)
      await this.selectHost(first.publicKey);
    else this.refreshLocalHostKey();
  }
  private dropHost(key: string) {
    const initial = this.state.initial!;
    const hosts = initial.hosts.filter((host) => host.publicKey !== key);
    const active = this.state.host?.publicKey === key;
    const observedHosts = { ...this.state.observedHosts };
    delete observedHosts[key];
    const record = this.connections.get(key);
    if (record?.retry) clearTimeout(record.retry);
    this.connections.delete(key);
    if (this.pendingHost?.publicKey === key) {
      this.pendingHost = undefined;
      this.pendingHostSelected = false;
    }
    const hostConnectionPhase = { ...this.state.hostConnectionPhase };
    const hostConnectionReason = { ...this.state.hostConnectionReason };
    delete hostConnectionPhase[key];
    delete hostConnectionReason[key];
    if (active) this.connection = undefined;
    this.update({
      initial: { ...initial, hosts },
      observedHosts,
      ...(active
        ? {
            host: undefined,
            connectionId: undefined,
            connected: false,
            revoked: false,
            disconnectedAt: undefined,
            devices: [],
          }
        : {}),
      hostConnectionPhase,
      hostConnectionReason,
      connectedHosts: this.state.connectedHosts.filter((item) => item !== key),
    });
    return Promise.all([
      externalEditorStore.getSnapshot().enabled &&
        externalEditorStore.clearHostSshDestination(key).then((ok) => {
          if (!ok) this.update({ storageError: true });
        }),
      clearCachedWorkspaceCatalog(key).catch(() =>
        this.update({ storageError: true }),
      ),
      stopPortForwards(key),
      record && this.releaseConnection(record),
    ]);
  }
  snippetsOf = (key: string) => this.connections.get(key)?.snippets;
  reloadSnippets = async (key: string) => {
    const record = this.connections.get(key);
    if (!record?.connected || !record.connectionId) return;
    const read = { snippets: record.snippets?.snippets ?? [], loading: true };
    record.snippets = read;
    this.update({});
    const result = await this.sendRequest(
      record.connectionId,
      "snippet.list",
      {},
    ).catch(() => undefined);
    // Never restore an old list over a newer event, disconnect or revocation.
    if (record.snippets !== read || this.connections.get(key) !== record)
      return;
    if (result?.ok) record.snippets = result.result;
    else if (result?.error.code === "invalid_request")
      record.snippets = { snippets: [], unsupported: true };
    else
      record.snippets = {
        snippets: read.snippets,
        error:
          (result && errorCopy[result.error.code]) || "Could not read this.",
      };
    this.update({});
  };
  // A write is tied to the current connection. Do not reconnect to deliver it later.
  async saveSnippet(key: string, params: SnippetParams["snippet.save"]) {
    const record = this.connections.get(key);
    if (!record?.connected || !record.connectionId) return;
    const previous = record.snippets?.snippets;
    const response = await this.sendRequest(
      record.connectionId,
      "snippet.save",
      params,
    );
    // Reflect the confirmed write even if refreshing the list fails. A newer
    // successful list has its own array and must not be overwritten.
    if (
      response?.ok &&
      "snippet" in response.result &&
      previous &&
      record.snippets?.snippets === previous
    ) {
      const saved = response.result.snippet;
      record.snippets.snippets = [
        ...previous.filter((item) => item.id !== saved.id),
        saved,
      ];
      this.update({});
    }
    return response;
  }
  async deleteSnippet(key: string, id: string) {
    const record = this.connections.get(key);
    if (!record?.connected || !record.connectionId) return;
    const previous = record.snippets?.snippets;
    const response = await this.sendRequest(
      record.connectionId,
      "snippet.delete",
      { id },
    );
    if (response?.ok && previous && record.snippets?.snippets === previous) {
      record.snippets.snippets = previous.filter((item) => item.id !== id);
      this.update({});
    }
    return response;
  }
  cliListOf = (key: string) => this.connections.get(key)?.clis;
  takeHostSnapshot(key: string) {
    const record = this.connections.get(key);
    if (!record?.snapshot) return;
    const snapshot = record.snapshot;
    const changes = record.earlyWorktrees;
    record.snapshot = undefined;
    record.earlyWorktrees = undefined;
    return { ...snapshot, changes };
  }
  async waitForHost(key: string) {
    const record = this.connections.get(key);
    if (
      !record ||
      record.revoked ||
      !this.state.initial?.hosts.some((host) => host.publicKey === key)
    )
      return;
    if (record.connected) return record.connectionId;
    const id = await this.reconnectHost(key).catch(() => undefined);
    return this.connections.get(key) === record &&
      record.connected &&
      record.connectionId === id
      ? id
      : undefined;
  }
  /** The open connection to a Host, for streams such as Terminals. */
  connectionIdOf = (hostKey: string) =>
    this.connections.get(hostKey)?.connectionId;
  isRevoked = (hostKey: string) =>
    this.connections.get(hostKey)?.revoked === true;
  subscribeHostEvents = (
    listener: (hostKey: string, event: HostEvent) => void,
  ) => {
    this.hostEventListeners.add(listener);
    return () => this.hostEventListeners.delete(listener);
  };
  private recordFor(host: HostInfo) {
    let record = this.connections.get(host.publicKey);
    if (!record) {
      record = {
        host,
        hostNameEventSeq: 0,
        connected: false,
        revoked: false,
        devices: [],
        backoff: 1000,
      };
      this.connections.set(host.publicKey, record);
      this.setPhase(
        host.publicKey,
        hostReconnectPaused(host.publicKey) ? "disconnected" : "connecting",
      );
    } else {
      record.host = host;
    }
    return record;
  }
  selectHost = async (publicKey: string) => {
    const host = this.state.initial?.hosts.find(
      (candidate) => candidate.publicKey === publicKey,
    );
    if (!host) return;
    if (this.state.host?.publicKey !== publicKey) {
      this.invitationOperationId = undefined;
      this.pendingInvitationOperationId = undefined;
      this.pendingInvitationStatus = undefined;
    }
    const record = this.recordFor(host);
    if (record.connectionId && record.promise)
      this.connection = { hostKey: publicKey, promise: record.promise };
    else this.connection = undefined;
    this.update({
      host,
      connectionId: record.connectionId,
      connected: record.connected,
      revoked: record.revoked,
      devices: record.devices,
      disconnectedAt: record.connected ? undefined : record.disconnectedAt,
      error: undefined,
      ...(this.state.host?.publicKey !== publicKey
        ? {
            invitation: undefined,
            invitationStatus: undefined,
            invitedDevice: undefined,
          }
        : {}),
    });
    this.refreshLocalHostKey();
    await this.saveHost(host, "select");
    if (!record.connected && !hostReconnectPaused(publicKey))
      void this.reconnectHost(publicKey).catch(() => undefined);
  };
  requestHost = async <M extends RequestMethod>(
    hostKey: string,
    method: M,
    params: RequestParamsByMethod[M],
    operationId = randomUuid(),
    /** Stops the request's stream, as reads are cancelled; the Host stops too. */
    signal?: AbortSignal,
  ): Promise<HostResponse<ResultByMethod[M]>> => {
    const record = this.connections.get(hostKey);
    if (!record) return undefined;
    let id = record.connectionId;
    if (!id || !record.connected) {
      try {
        id = await this.reconnectHost(hostKey);
      } catch {
        return undefined;
      }
    }
    if (
      !record.connected ||
      record.connectionId !== id ||
      this.connections.get(hostKey) !== record
    )
      return;
    if (method === "cli.list" && record.clis) {
      // A picker may cancel its own read without cancelling other consumers.
      signal?.throwIfAborted();
      const response = await record.clis.read(
        (params as RequestParamsByMethod["cli.list"]).refreshUsage,
      );
      signal?.throwIfAborted();
      return response as HostResponse<ResultByMethod[M]>;
    }
    if (!signal) {
      if (method === "teams.list" && record.teams)
        return record.teams.read(
          () =>
            this.sendRequest(
              id,
              "teams.list",
              { includeHistory: false },
              operationId,
            ),
          (list) => teamLists.publish(hostKey, list),
        ) as Promise<HostResponse<ResultByMethod[M]>>;
      if (method === "automation.list" && record.automations)
        return record.automations.read(
          () => this.sendRequest(id, "automation.list", {}, operationId),
          (list) => automationLists.publish(hostKey, list),
        ) as Promise<HostResponse<ResultByMethod[M]>>;
    }
    // Board, workspace routing and bulk replacement also read team records.
    const omitHistory =
      method === "teams.read" ||
      method === "teams.duplicate" ||
      method === "teams.model.replace" ||
      method === "teams.list";
    const result = await this.sendRequest(
      id,
      method,
      omitHistory ? { ...params, includeHistory: false } : params,
      operationId,
      signal,
    );
    if (result?.ok && id === record.connectionId) {
      if (
        [
          "teams.create",
          "teams.save",
          "teams.memo",
          "teams.restore",
          "teams.duplicate",
          "teams.hidden.set",
          "teams.delete",
          "teams.model.replace",
          "teams.settings",
        ].includes(method)
      ) {
        record.teams?.invalidate();
        teamLists.refresh(hostKey);
      }
      if (
        [
          "terminal.defaultShell.set",
          "cli.arguments.set",
          "cli.definition.save",
          "cli.definition.simple",
          "cli.definition.remove",
          "cli.icon.set",
        ].includes(method)
      )
        record.clis?.invalidate();
    }
    return result;
  };
  private sendRequest = async <M extends RequestMethod>(
    id: string,
    method: M,
    params: RequestParamsByMethod[M],
    operationId = randomUuid(),
    signal?: AbortSignal,
  ): Promise<HostResponse<ResultByMethod[M]>> => {
    const request = {
      kind: "request",
      method,
      operationId,
      params,
    } as RequestByMethod;
    signal?.throwIfAborted();
    if (signal && method === "folders.open")
      webNotifications.markChange(signal);
    const cancel = () => {
      void native.cancelStream(operationId).catch(() => undefined);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      const response = await this.send(
        id,
        request,
        false,
        signal ? operationId : undefined,
      );
      signal?.throwIfAborted();
      if (!response.ok) return response;
      return { ok: true, result: parseResult(method, response.result) };
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      throw error;
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  };
  private releaseConnection(record: HostConnection, disconnect = true) {
    const connectionId = record.connectionId;
    this.endEvents(record);
    if (connectionId) this.connectionHosts.delete(connectionId);
    record.connectionId = undefined;
    record.promise = undefined;
    record.ready = undefined;
    if (disconnect && connectionId)
      record.disconnecting = native
        .disconnect(connectionId)
        .catch(() => undefined);
    this.setConnected(record, false);
    return record.disconnecting;
  }
  private disconnected(
    record: HostConnection,
    disconnect: boolean,
    error?: unknown,
  ) {
    this.releaseConnection(record, disconnect);
    const hostKey = record.host.publicKey;
    if (this.state.host?.publicKey === hostKey) {
      this.connection = undefined;
      this.update({
        connectionId: undefined,
        connected: false,
        disconnectedAt: record.disconnectedAt,
      });
    }
    this.scheduleHostReconnect(hostKey, failureReason(error));
  }
  private revoked(record: HostConnection, disconnect = true) {
    if (
      record.revoked ||
      this.connections.get(record.host.publicKey) !== record
    )
      return;
    record.revoked = true;
    void clearCachedWorkspaceCatalog(record.host.publicKey).catch(() =>
      this.update({ storageError: true }),
    );
    this.releaseConnection(record, disconnect);
    if (record.retry) clearTimeout(record.retry);
    record.retry = undefined;
    if (this.state.host?.publicKey === record.host.publicKey) {
      this.connection = undefined;
      this.update({
        connected: false,
        revoked: true,
        connectionId: undefined,
        disconnectedAt: record.disconnectedAt,
        error: undefined,
      });
    } else this.update({});
  }
  private canReconnect() {
    if (native.isProductWeb && webSessionProblem()) return false;
    // useWebViewport follows rotation and ignores a software keyboard resize.
    const mobile = native.isWebRuntime
      ? document.documentElement.dataset.ioriMobile === "true"
      : this.state.initial?.mobile;
    return !mobile || this.foreground || this.backgroundConnection;
  }
  setForeground = (foreground: boolean) => {
    // A notification may focus a still-hidden page before visibilitychange.
    if (
      native.isProductWeb &&
      foreground &&
      document.visibilityState === "hidden"
    )
      return;
    if (this.foreground !== foreground) {
      this.foreground = foreground;
      this.update({ foreground });
    }
    if (!this.canReconnect()) {
      if (native.isProductWeb) webNotifications.deferLookup();
      for (const record of this.connections.values()) {
        if (record.retry) clearTimeout(record.retry);
        record.retry = undefined;
        if (record.connectionId) this.releaseConnection(record);
        else if (!record.revoked)
          this.setPhase(record.host.publicKey, "disconnected");
      }
      this.connection = undefined;
      this.update({
        connectionId: undefined,
        connected: false,
        disconnectedAt: this.state.host
          ? this.connections.get(this.state.host.publicKey)?.disconnectedAt
          : undefined,
      });
    } else {
      for (const record of this.connections.values())
        if (
          !record.connected &&
          !record.revoked &&
          record.host.publicKey !== this.pairingHost
        )
          void this.reconnectHost(record.host.publicKey).catch(() => undefined);
    }
  };
  private scheduleHostReconnect(
    hostKey: string,
    reason?: HostConnectionReason,
  ) {
    const record = this.connections.get(hostKey);
    if (
      !record ||
      this.pairingHost === hostKey ||
      !this.canReconnect() ||
      record.revoked ||
      hostReconnectPaused(hostKey)
    )
      return;
    this.setPhase(
      hostKey,
      "reconnecting",
      reason ?? this.state.hostConnectionReason[hostKey],
    );
    if (record.retry) return;
    const delay = Math.min(10000, record.backoff * (0.8 + Math.random() * 0.4));
    record.backoff = Math.min(10000, record.backoff * 1.6);
    const retry = setTimeout(() => {
      record.retry = undefined;
      void this.reconnectHost(hostKey).catch(() => undefined);
    }, delay);
    record.retry = retry;
  }
  private async connect(host: HostInfo) {
    // An invitation can supply a new address. Keep the saved one until pair succeeds.
    const record = this.connections.get(host.publicKey) ?? this.recordFor(host);
    if (record.disconnecting) {
      await record.disconnecting;
      record.disconnecting = undefined;
    }
    if (!this.canReconnect()) throw new Error("Host is unavailable");
    if (record.connectionId) return record.connectionId;
    if (record.promise) return record.promise;
    const promise = native.connect(host).then(({ connectionId }) => {
      if (
        !this.canReconnect() ||
        this.connections.get(host.publicKey) !== record
      ) {
        record.disconnecting = native
          .disconnect(connectionId)
          .catch(() => undefined);
        throw new Error("Host is unavailable");
      }
      record.connectionId = connectionId;
      this.connectionHosts.set(connectionId, host.publicKey);
      if (this.state.host?.publicKey === host.publicKey)
        this.update({ connectionId });
      return connectionId;
    });
    record.promise = promise;
    if (this.state.host?.publicKey === host.publicKey)
      this.connection = { hostKey: host.publicKey, promise };
    try {
      return await promise;
    } catch (error) {
      record.promise = undefined;
      if (this.connection?.hostKey === host.publicKey)
        this.connection = undefined;
      throw error;
    }
  }
  private reconnectHost = async (hostKey: string) => {
    const record = this.connections.get(hostKey);
    if (
      !record ||
      record.revoked ||
      hostReconnectPaused(hostKey) ||
      !this.canReconnect()
    )
      throw new Error("Host is unavailable");
    if (record.retry) clearTimeout(record.retry);
    record.retry = undefined;
    if (record.ready) return record.ready;
    // A retry scheduled while connecting can fire after the connection is ready.
    // Keep its live event subscription instead of opening a gap in delivery.
    if (record.connected && record.connectionId) return record.connectionId;
    const reason = this.state.hostConnectionReason[hostKey];
    this.setPhase(
      hostKey,
      record.disconnectedAt || reason ? "reconnecting" : "connecting",
      reason,
    );
    const ready = this.connect(record.host).then(async (id) => {
      if (record.ready !== ready || record.connectionId !== id)
        throw new Error("Host is unavailable");
      await this.subscribeEvents(record, id);
      if (record.connectionId !== id || !record.connected)
        throw new Error("Host is unavailable");
      return id;
    });
    record.ready = ready;
    try {
      return await ready;
    } catch (error) {
      if (record.ready === ready) {
        if (error === "not_registered") {
          this.revoked(record);
          throw error;
        }
        this.setConnected(record, false);
        if (this.state.host?.publicKey === hostKey)
          this.update({
            connected: false,
            disconnectedAt: record.disconnectedAt,
          });
        this.scheduleHostReconnect(hostKey, failureReason(error));
      }
      throw error;
    } finally {
      if (record.ready === ready) record.ready = undefined;
    }
  };
  reconnect = () => {
    if (this.reconnecting) return this.reconnecting;
    this.reconnecting = this.attemptReconnect().finally(() => {
      this.reconnecting = undefined;
    });
    return this.reconnecting;
  };
  private attemptReconnect = async () => {
    if (!this.state.host || this.state.revoked || !this.canReconnect()) return;
    try {
      await this.reconnectHost(this.state.host.publicKey);
    } catch {
      // Reconnect scheduling is owned by the Host record.
    }
  };
  private async send(
    id: string,
    request: Request,
    showError = true,
    cancelKey?: string,
  ) {
    const response = responseSchema.parse(
      JSON.parse(await native.request(id, JSON.stringify(request), cancelKey)),
    );
    if (!response.ok) {
      const hostKey = this.connectionHosts.get(id);
      const record = hostKey ? this.connections.get(hostKey) : undefined;
      if (response.error.code === "not_registered") {
        if (record?.connectionId === id) this.revoked(record);
      } else if (response.error.code === "device_not_found") {
        if (request.method === "devices.revoke" && record) {
          record.devices = record.devices.filter(
            (device) => device.publicKey !== request.params.publicKey,
          );
          if (this.state.host?.publicKey === hostKey)
            this.update({ devices: record.devices });
        }
      } else if (
        showError &&
        (this.state.host?.publicKey === hostKey || request.method === "pair")
      )
        this.update({ error: errorCopy[response.error.code] });
    }
    return response;
  }
  pair = async (
    invite: Invite,
    deviceName: string,
    sshDestination?: string,
  ) => {
    const previousHost = this.state.host;
    this.pairingHost = invite.hostKey;
    const target = this.connections.get(invite.hostKey);
    if (target?.retry) {
      clearTimeout(target.retry);
      target.retry = undefined;
    }
    let registered = false;
    try {
      registered = await this.useInvite(invite, deviceName, sshDestination);
      return registered;
    } finally {
      this.pairingHost = undefined;
      if (registered) this.refreshLocalHostKey();
      const record = this.connections.get(invite.hostKey);
      if ((registered || target) && !record?.connected && !record?.ready)
        this.scheduleHostReconnect(invite.hostKey);
      if (!registered && previousHost && !this.state.revoked)
        void this.reconnect();
    }
  };
  private useInvite = async (
    invite: Invite,
    deviceName: string,
    sshDestination?: string,
  ) => {
    this.clearError();
    const host = {
      publicKey: invite.hostKey,
      hostName: invite.hostName,
      addresses: invite.addresses,
      relay: invite.relayUrl ? { url: invite.relayUrl } : undefined,
    };
    if (this.pairOperation?.secret !== invite.secret)
      this.pairOperation = { secret: invite.secret, id: randomUuid() };
    let id: string;
    try {
      id = await this.connect(host);
    } catch {
      this.update({
        error:
          "Could not reach the Host. Retry with this invitation or check that the Host is running.",
      });
      return false;
    }
    try {
      const response = await this.send(id, {
        kind: "request",
        method: "pair",
        operationId: this.pairOperation.id,
        params: { secret: invite.secret, deviceName },
      });
      if (!response.ok) return false;
      const result = parseResult("pair", response.result);
      const existing = this.registeredHost(invite);
      const host: HostInfo = {
        ...result.host,
        sshDestination: sshDestination ?? existing?.sshDestination,
        publicKey: invite.hostKey,
        addresses: mergeAddresses(invite.addresses, result.host.addresses),
      };
      const record = this.recordFor(host);
      this.endEvents(record, true);
      record.ready = undefined;
      record.devices = withRegisteredDevice(
        existing ? record.devices : [],
        result.device,
      );
      record.revoked = false;
      this.setConnected(record, false);
      record.disconnectedAt = undefined;
      record.connectionId = id;
      this.connectionHosts.set(id, host.publicKey);
      this.connection = {
        hostKey: host.publicKey,
        promise: Promise.resolve(id),
      };
      this.update({
        connectionId: id,
        host,
        revoked: false,
        connected: false,
        disconnectedAt: record.disconnectedAt,
        devices: record.devices,
        invitation: undefined,
        invitationStatus: undefined,
        invitedDevice: undefined,
        registrationReadHostKey: invite.hostKey,
      });
      this.invitationOperationId = undefined;
      this.pendingInvitationOperationId = undefined;
      this.pendingInvitationStatus = undefined;
      this.forgottenHosts = this.forgottenHosts.filter(
        (key) => key !== host.publicKey,
      );
      await native.saveView("forgotten-hosts", this.forgottenHosts);
      await this.clearRemoval(host.publicKey);
      await this.saveHost(host, "select");
      // Pairing is already committed. A lost snapshot needs a reconnect,
      // never another use of the invitation.
      this.pairOperation = undefined;
      await this.reconnectHost(host.publicKey).catch(() => undefined);
      return !record.revoked;
    } catch {
      // The stream was lost: do not declare the operation failed or replay it.
      return false;
    }
  };
  private endEvents(record: HostConnection, cancel = false) {
    const subscription = record.events;
    if (!subscription) return;
    record.events = undefined;
    subscription.snapshot?.reject(new Error("Host is unavailable"));
    if (cancel)
      void native.cancelStream(subscription.id).catch(() => undefined);
  }
  private subscribeEvents(record: HostConnection, id: string) {
    const subscriptionId = randomUuid();
    // The native reply only confirms that the request was sent. The first
    // frame may arrive even before that reply on either platform.
    return new Promise<void>((resolve, reject) => {
      record.events = { id: subscriptionId, snapshot: { resolve, reject } };
      void native
        .subscribe(
          id,
          JSON.stringify({
            kind: "subscribe",
            method: "events",
            operationId: subscriptionId,
            params: {},
          }),
          subscriptionId,
        )
        .catch((error) => {
          if (record.events?.id !== subscriptionId || !record.events.snapshot)
            return;
          // The connection may have closed before native_connect returned its
          // id. Acquire a live connection on retry instead of reusing a dead id.
          if (error === "not_registered") this.revoked(record);
          else this.disconnected(record, true, error);
        });
    });
  }
  private async saveHost(
    host: HostInfo,
    action: "sync" | "select" | "editAddresses" = "sync",
  ) {
    // Address edits are drafts until saved. Settings owns the error and retry.
    if (action !== "editAddresses") this.recordFor(host);
    const selectHost =
      action === "select" ||
      (this.pendingHost?.publicKey === host.publicKey &&
        this.pendingHostSelected);
    const registration = this.connections.get(host.publicKey);
    try {
      await native.saveHost(host, selectHost);
      if (this.connections.get(host.publicKey) !== registration) return;
      // A name update can arrive while the previous registration is being saved.
      if (registration && registration.host !== host)
        host = withHostName(host, registration.host);
      this.pendingHost = undefined;
      this.pendingHostSelected = false;
      this.update({
        storageError: false,
        initial: this.state.initial
          ? (() => {
              const hosts = this.state.initial!.hosts;
              const exists = hosts.some(
                (item) => item.publicKey === host.publicKey,
              );
              const updated = exists
                ? hosts.map((item) =>
                    item.publicKey === host.publicKey ? host : item,
                  )
                : [...hosts, host];
              return {
                ...this.state.initial,
                activeHostKey: selectHost
                  ? host.publicKey
                  : this.state.initial!.activeHostKey,
                hosts: updated,
              };
            })()
          : undefined,
      });
    } catch (error) {
      if (action === "editAddresses") throw error;
      if (this.connections.get(host.publicKey) !== registration) return;
      this.pendingHost = registration?.host ?? host;
      this.pendingHostSelected = selectHost;
      this.update({ storageError: true });
    }
  }
  retrySave = async () => {
    if (this.pendingHost) await this.saveHost(this.pendingHost);
  };
  markRegistrationDevicesRead = (hostKey: string) => {
    if (this.state.registrationReadHostKey === hostKey)
      this.update({ registrationReadHostKey: undefined });
  };
  createInvite = async () => {
    const { connectionId, host } = this.state;
    if (!connectionId || !host) return;
    this.clearError();
    const operationId = randomUuid();
    this.pendingInvitationOperationId = operationId;
    this.pendingInvitationStatus = undefined;
    try {
      const response = await this.send(connectionId, {
        kind: "request",
        method: "invite.create",
        operationId,
        params: {},
      });
      if (
        response.ok &&
        this.state.host?.publicKey === host.publicKey &&
        this.pendingInvitationOperationId === operationId
      ) {
        const { invite } = parseResult("invite.create", response.result);
        this.invitationOperationId = operationId;
        this.update({
          invitation: invite,
          invitationStatus: this.pendingInvitationStatus,
          invitedDevice: undefined,
        });
      }
    } catch {
      /* A lost response does not establish a failed invitation. */
    } finally {
      if (this.pendingInvitationOperationId === operationId) {
        this.pendingInvitationOperationId = undefined;
        this.pendingInvitationStatus = undefined;
      }
    }
  };
  revoke = async (publicKey: string) => {
    const { connectionId, host } = this.state;
    if (!connectionId || !host) return false;
    const record = this.connections.get(host.publicKey);
    try {
      const response = await this.send(
        connectionId,
        {
          kind: "request",
          method: "devices.revoke",
          operationId: randomUuid(),
          params: { publicKey },
        },
        false,
      );
      if (response.ok) {
        if (record)
          record.devices = record.devices.filter(
            (d) => d.publicKey !== publicKey,
          );
        if (this.state.host?.publicKey === host.publicKey) {
          this.update({
            devices: this.state.devices.filter(
              (d) => d.publicKey !== publicKey,
            ),
          });
        }
        if (publicKey === this.state.initial?.publicKey && record)
          this.revoked(record);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };
  updateHostName = async (name?: string) => {
    const hostKey = this.state.host?.publicKey;
    if (!hostKey) return false;
    const record = this.connections.get(hostKey);
    if (!record) return false;
    const seqBefore = record.hostNameEventSeq;
    const result = await this.requestHost(
      hostKey,
      "host.name.set",
      name === undefined ? {} : { name },
    );
    if (!result?.ok || this.connections.get(hostKey) !== record) return false;
    // A snapshot or name event can already contain a newer edit.
    if (record.hostNameEventSeq === seqBefore)
      this.observeHost(record, withHostName(record.host, result.result));
    return true;
  };
  updateRelay = async (relay?: RelaySettings) => {
    const host = this.state.host;
    if (!host) return false;
    const result = await this.requestHost(host.publicKey, "host.relay.set", {
      relay,
    });
    if (!result?.ok) return false;
    const updated = {
      ...(this.connections.get(host.publicKey)?.host ?? host),
      relay: result.result.relay,
    };
    if (this.state.host?.publicKey === host.publicKey)
      this.update({ host: updated });
    await this.saveHost(updated);
    return true;
  };
  updateAddresses = async (addresses: string[]) => {
    if (!this.state.host) return;
    let host = { ...this.state.host, addresses };
    const hostKey = host.publicKey;
    await this.saveHost(host, "editAddresses");
    const record = this.connections.get(hostKey);
    const active = this.state.host?.publicKey === hostKey;
    if (record) {
      host = withHostName(host, record.host);
      record.host = host;
      if (record.retry) clearTimeout(record.retry);
      record.retry = undefined;
      this.releaseConnection(record);
    }
    if (active) {
      this.update({ host, connectionId: undefined, connected: false });
      this.connection = undefined;
    }
    try {
      await this.reconnectHost(hostKey);
    } catch {
      // reconnectHost schedules the next attempt on this Host's record.
    }
  };
}

export const connection = new ConnectionController();
