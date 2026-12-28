import { ItemButton } from "../components/ui/item-button.tsx";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Bot, Copy } from "lucide-react";
import { cn } from "cn";
import type { BrowserPreviewShareSummary, HostInfo } from "@iori/protocol";
import { useTick } from "../CliStatus.tsx";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import { registerLowerBand } from "../components/flow/lower-band-inset.ts";
import { Button } from "../components/ui/button.tsx";
import { useUiTranslation } from "../components/use-ui-translation.ts";
import { connection } from "../connection.ts";
import { native } from "../native.ts";
import { notices } from "../notices.ts";
import {
  withTerminalNumber,
  type NumberedTitles,
} from "../terminal/terminal-disambiguation.ts";
import {
  previewActionLabels,
  previewPermissions,
  previewTimeLeft,
} from "./browser-preview-helpers.ts";

export type PreviewShare = BrowserPreviewShareSummary & {
  hostKey: string;
  tabId?: string;
};

export async function copyPreviewPrompt(t: (key: string) => string) {
  const text = await native
    .clipboardWrite(
      t("Inspect the shared Web Preview with iori preview snapshot."),
    )
    .then(
      () => t("Copied"),
      () => t("Could not copy."),
    );
  notices.show({ key: "preview-prompt", text });
}

// 表示用 ID からはタブを復元できない。ページのストリームで判明した対応だけを
// Client のメモリに残し、別の worktree へ移った後は Host の状態通知で更新する。
function useShares() {
  const [shares, setShares] = useState<PreviewShare[]>([]);
  const sync = useCallback(
    (hostKey: string, active: BrowserPreviewShareSummary[]) => {
      setShares((current) => {
        if (!active.length && !current.some((item) => item.hostKey === hostKey))
          return current;
        return [
          ...current.filter((item) => item.hostKey !== hostKey),
          ...active.map((share) => ({
            ...share,
            hostKey,
            tabId: current.find(
              (item) =>
                item.hostKey === hostKey && item.shareId === share.shareId,
            )?.tabId,
          })),
        ];
      });
    },
    [],
  );
  const updateTab = useCallback(
    (hostKey: string, tabId: string, share?: BrowserPreviewShareSummary) => {
      setShares((current) => {
        const index = current.findIndex(
          (item) =>
            item.hostKey === hostKey &&
            (item.tabId === tabId || item.shareId === share?.shareId),
        );
        if (!share)
          return index === -1 ? current : current.filter((_, i) => i !== index);
        const next = [...current];
        next[index === -1 ? current.length : index] = {
          ...share,
          hostKey,
          tabId,
        };
        return next;
      });
    },
    [],
  );
  const controls = useStopSharing((hostKey, shareId) => {
    setShares((current) =>
      current.filter(
        (item) => item.hostKey !== hostKey || item.shareId !== shareId,
      ),
    );
  });
  return { shares, updateTab, sync, ...controls };
}

function useStopSharing(
  onStopped?: (hostKey: string, shareId: string) => void,
) {
  const [stops, setStops] = useState<Record<string, "pending" | "failed">>({});
  async function stop(hostKey: string, shareId: string) {
    if (stops[shareId] === "pending") return;
    setStops((current) => ({ ...current, [shareId]: "pending" }));
    const response = await connection
      .requestHost(hostKey, "browserPreview.stopShare", { shareId })
      .catch(() => undefined);
    if (response?.ok) onStopped?.(hostKey, shareId);
    setStops((current) => {
      const next = { ...current };
      if (response?.ok) delete next[shareId];
      else next[shareId] = "failed";
      return next;
    });
  }
  return { stops, stop };
}

const ShareContext = createContext<ReturnType<typeof useShares> | undefined>(
  undefined,
);
export function usePreviewShares() {
  return useContext(ShareContext);
}

// 接続直後の共有通知は画面の表示より先に届くことがある。
const sharesByHost = new Map<string, BrowserPreviewShareSummary[]>();
const shareListeners = new Set<(hostKey: string) => void>();
connection.subscribeHostEvents((hostKey, event) => {
  if (event.type !== "browserPreview.changed") return;
  const active = event.status.activeShares;
  if (active?.length) sharesByHost.set(hostKey, active);
  else sharesByHost.delete(hostKey);
  for (const listener of shareListeners) listener(hostKey);
});
connection.subscribe(() => {
  const { connectedHosts } = connection.getSnapshot();
  for (const key of sharesByHost.keys()) {
    if (connectedHosts.includes(key)) continue;
    sharesByHost.delete(key);
    for (const listener of shareListeners) listener(key);
  }
});

function HostShares({
  hostKey,
  connected,
}: {
  hostKey: string;
  connected: boolean;
}) {
  const { sync } = usePreviewShares()!;
  useEffect(() => {
    if (!connected) return;
    const update = (key: string) => {
      if (key === hostKey) sync(key, sharesByHost.get(key) ?? []);
    };
    update(hostKey);
    shareListeners.add(update);
    return () => {
      shareListeners.delete(update);
      sync(hostKey, []);
    };
  }, [hostKey, connected, sync]);
  return null;
}

export function BrowserPreviewShares({
  hosts,
  connectedHosts,
  children,
}: {
  hosts: HostInfo[];
  connectedHosts: string[];
  children: ReactNode;
}) {
  const value = useShares();
  return (
    <ShareContext.Provider value={value}>
      {hosts.map(
        (host) =>
          host.browserPreviewAvailable && (
            <HostShares
              key={host.publicKey}
              hostKey={host.publicKey}
              connected={connectedHosts.includes(host.publicKey)}
            />
          ),
      )}
      {children}
    </ShareContext.Provider>
  );
}

export function PreviewStopButton({
  hostKey,
  shareId,
  disabled,
  mobile,
  compact,
}: {
  hostKey: string;
  shareId: string;
  disabled?: boolean;
  mobile?: boolean;
  compact?: boolean;
}) {
  const t = useUiTranslation();
  const workspace = usePreviewShares();
  const local = useStopSharing();
  const { stops, stop } = workspace ?? local;
  const state = stops[shareId];
  return (
    <>
      {state === "failed" && (
        <span
          className="min-w-0 text-xs text-status-failed-text wrap-anywhere"
          role="alert"
        >
          {t("Could not confirm that sharing stopped.")}
        </span>
      )}
      <Button
        variant="destructive"
        className={
          compact
            ? mobile
              ? "h-touch-lg min-w-touch-lg"
              : "h-4.5 rounded-sm px-1.5 pointer-coarse:min-h-0"
            : "mobile:min-h-touch-lg"
        }
        disabled={disabled}
        pending={state === "pending"}
        onClick={() => void stop(hostKey, shareId)}
      >
        {t(state === "failed" ? "Retry" : "Stop sharing")}
      </Button>
    </>
  );
}

type ShareBarProps = {
  mobile: boolean;
  overlay: boolean;
  numberedTitlesByHost: Record<string, NumberedTitles>;
  onPreview: (share: PreviewShare) => void;
  onTerminal: (share: PreviewShare) => void;
};

export function BrowserPreviewShareBar({
  hosts,
  ...props
}: ShareBarProps & { hosts: HostInfo[] }) {
  const { shares } = usePreviewShares()!;
  const active = shares.filter((share) =>
    hosts.some((host) => host.publicKey === share.hostKey),
  );
  if (!active.length) return null;
  return <ActiveShares active={active} {...props} />;
}

function ActiveShares({
  active,
  mobile,
  overlay,
  numberedTitlesByHost,
  onPreview,
  onTerminal,
}: ShareBarProps & { active: PreviewShare[] }) {
  const t = useUiTranslation();
  const { stops } = usePreviewShares()!;
  const now = useTick(true);
  return (
    <div
      ref={registerLowerBand}
      data-iori-part="preview-share-bar"
      className={cn(
        "min-w-0 snap-y snap-mandatory overflow-y-auto overscroll-contain bg-sidebar text-xs text-foreground",
        mobile ? "h-touch-lg" : "h-5.5",
        overlay &&
          "fixed right-(--iori-safe-right) bottom-(--iori-safe-bottom) left-(--iori-safe-left) z-(--z-sticky)",
      )}
    >
      {active.map((share, index) => {
        const { shareId, origin, permission, status, lastAction, expiresAt } =
          share;
        const numbered = numberedTitlesByHost[share.hostKey]?.get(
          share.terminalId,
        );
        const agentLabel = numbered
          ? withTerminalNumber(numbered.title, numbered.displayNumber)
          : share.agentLabel;
        const detail = [
          t(previewPermissions[permission]),
          t(status === "acting" ? "Interacting" : "Idle"),
          lastAction && t(previewActionLabels[lastAction]),
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <div
            key={shareId}
            className="flex h-full min-w-0 snap-start items-center gap-1 bg-status-running-bg px-1"
          >
            {active.length > 1 && (
              <span className="text-2xs tabular-nums">
                {index + 1}/{active.length}
              </span>
            )}
            {stops[shareId] !== "failed" && (
              <>
                <div
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-x-2 whitespace-nowrap",
                    mobile &&
                      "relative grid grid-cols-2 gap-x-1 text-2xs leading-tight",
                  )}
                >
                  <ItemButton
                    kind="inline"
                    className={cn(
                      "flex items-center gap-1 hover:underline",
                      mobile && "h-touch-lg pb-4",
                    )}
                    title={origin}
                    disabled={!share.tabId}
                    onClick={() => onPreview(share)}
                  >
                    <Bot
                      className="size-3.5 shrink-0 text-status-running-text"
                      aria-hidden
                    />
                    <span className="sr-only">{t("Sharing")} </span>
                    <MiddleEllipsis
                      text={origin}
                      className="min-w-0 overflow-hidden"
                    />
                  </ItemButton>
                  <ItemButton
                    kind="inline"
                    className={cn(
                      "text-left hover:underline",
                      mobile && "h-touch-lg pb-4",
                    )}
                    title={agentLabel}
                    onClick={() => onTerminal(share)}
                  >
                    <MiddleEllipsis
                      text={agentLabel}
                      className="block overflow-hidden"
                    />
                  </ItemButton>
                  <span
                    className={cn(
                      "flex min-w-0 items-center gap-1 tabular-nums",
                      mobile &&
                        "pointer-events-none absolute inset-x-0 bottom-1",
                    )}
                  >
                    <span className="truncate" title={detail}>
                      {detail}
                    </span>
                    <span className="shrink-0">
                      {previewTimeLeft(expiresAt, now, t)}
                    </span>
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className={
                    mobile
                      ? "size-touch-lg"
                      : "size-4.5 pointer-coarse:min-h-0 pointer-coarse:min-w-0"
                  }
                  aria-label={t("Copy prompt")}
                  title={t("Copy prompt")}
                  onClick={() => void copyPreviewPrompt(t)}
                >
                  <Copy aria-hidden />
                </Button>
              </>
            )}
            <PreviewStopButton
              compact
              mobile={mobile}
              hostKey={share.hostKey}
              shareId={shareId}
            />
          </div>
        );
      })}
    </div>
  );
}
