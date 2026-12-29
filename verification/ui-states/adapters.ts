import { readingCi, readingLog } from "./reading-fixtures.ts";
import { current, stateId } from "./runtime.ts";
import { host, version, terminalFontNames } from "./fixtures.ts";

const previewHost = stateId.startsWith("token-")
  ? {
      ...host,
      os: stateId.includes("-windows-")
        ? "Windows"
        : stateId.includes("-linux-")
          ? "Linux"
          : undefined,
    }
  : host;
const snapshot = {
  observedHosts: {},
  hostConnectionPhase: {
    [host.publicKey]:
      stateId === "B1"
        ? "connecting"
        : stateId === "B2-disconnected"
          ? "disconnected"
          : "connected",
  },
  connectedHosts: ["B1", "B2-disconnected"].includes(stateId)
    ? []
    : [host.publicKey],
  initial: {
    mobile: stateId === "B8",
    hosts: [previewHost],
    canSetupHost: true,
  },
  host,
  devices: [],
  hosts: {},
  clis: {},
};
export const connection = {
  subscribe: () => () => {},
  subscribeHostEvents: () => () => {},
  clearError: () => {},
  requestHost: async (_host: string, method: string) => ({
    ok: true,
    result:
      stateId.startsWith("reading-") && method === "forge.ci"
        ? readingCi(stateId === "reading-6")
        : stateId.startsWith("reading-") && method === "forge.ci.log"
          ? readingLog
          : { folders: [] },
  }),
  getSnapshot: () => snapshot,
  connectionIdOf: () => "ui-state",
};
// どのボタンを押してもnativeやHostへは接続しない。処理の遷移は扱わない。
export const native = {
  fontFamilies: async () => terminalFontNames,
  loadView: async () => undefined,
  saveView: async () => {},
};
export const hasWindowChrome = false;
export const portForwardingSupported = () => false;
export const clientVersion = version;
export const hostReleaseNotes = "";
export const hostNeedsUpdate = () => false;
export const useHostMaintenance = () => undefined;
export const useHostOperations = () => ({});
export const canUpdateHost = () => false;
export const inProgress = () => false;
export const sendingMaintenance: typeof import("../../apps/client/src/updates/host-controller.ts").sendingMaintenance =
  () => false;
export const needsStop = (plan: import("@iori/protocol").MaintenancePlan) =>
  plan.targets.length > 0 || (!plan.canContinue && plan.hasOpenTerminals);
export const prepareHostMaintenance = async () => current.flow?.phase;
export const performHostMaintenance = async () => undefined;
