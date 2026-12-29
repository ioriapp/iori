import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  normalizeBrowserPreviewUrl,
  type BrowserPreviewColorScheme,
  type BrowserPreviewServerMessage,
  type ChildSummary,
  type TerminalSummary,
} from "@iori/protocol";
import { AsyncState } from "../components/AsyncState.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import { Input } from "../components/ui/input.tsx";
import { useWebBackDepth } from "../hooks/use-web-back.ts";
import { notices } from "../notices.ts";
import { useUiTranslation } from "../components/use-ui-translation.ts";
import { usePreviewShares } from "./BrowserPreviewShareBar.tsx";
import { BrowserPreviewShareDialog } from "./BrowserPreviewShareDialog.tsx";
import { native } from "../native.ts";
import { randomUuid } from "../random-uuid.ts";
import { BrowserPreviewCanvas } from "./BrowserPreviewCanvas.tsx";
import { BrowserPreviewEmptyStart } from "./BrowserPreviewEmptyStart.tsx";
import {
  BrowserPreviewSetupCard,
  LaunchError,
  StatusFeedback,
} from "./BrowserPreviewSetupCard.tsx";
import { BrowserPreviewToolbar } from "./BrowserPreviewToolbar.tsx";
import {
  PreviewBlocked,
  PreviewDialog,
  PreviewKeyboard,
  PreviewNotice,
  PreviewRecovery,
  PreviewSelect,
  type PreviewFailure,
} from "./BrowserPreviewOverlays.tsx";
import { compactPreviewAddress } from "./browser-preview-helpers.ts";
import {
  viewportWidths,
  type BrowserPreviewStrings,
  type BrowserPreviewViewportMode,
  type PreviewEvent,
  type SendPreview,
} from "./types.ts";
import {
  useBrowserPreviewStatus,
  type BrowserPreviewController,
} from "./use-browser-preview-status.ts";
import { useBrowserPreviewStream } from "./use-browser-preview-stream.ts";

export type BrowserPreviewPaneProps = {
  tabId: string;
  terminals: TerminalSummary[];
  childrenOnHost: ChildSummary[];
  hostKey: string;
  hostName: string;
  hostConnected: boolean;
  worktreePath: string;
  url?: string;
  sessionId?: string;
  visible: boolean;
  mobile: boolean;
  colorScheme: BrowserPreviewColorScheme;
  strings: BrowserPreviewStrings;
  onOpenSettings: () => void;
  /** True if another tab already shows this address. */
  onOpenUrl?: (url: string) => boolean;
  onOpenTerminal: () => void;
  onClose: () => void;
  onRegisterBackHandler?: (handler: (() => boolean) | undefined) => void;
  /** 外側のタブの × から閉じる場合も、登録された関数を呼んでからタブを外す。 */
  onRegisterCloseHandler?: (handler: (() => Promise<void>) | undefined) => void;
  onSessionChange?: (sessionId: string | undefined) => void;
  onPageChange?: (url: string, title: string) => void;
};

export function BrowserPreviewPane(props: BrowserPreviewPaneProps) {
  return (
    <PreviewTab
      key={JSON.stringify([props.hostKey, props.worktreePath])}
      {...props}
    />
  );
}

function PreviewTab(props: BrowserPreviewPaneProps) {
  const {
    hostKey,
    hostName,
    hostConnected,
    worktreePath,
    mobile,
    strings,
    url,
    onOpenSettings,
  } = props;
  const preview = useBrowserPreviewStatus(hostKey, hostConnected);
  const [address, setAddress] = useState(() => {
    if (!url) return;
    const normalized = normalizeBrowserPreviewUrl(url);
    return normalized.ok ? normalized.url : undefined;
  });
  const { sessionId, onSessionChange } = props;
  useEffect(() => {
    if (sessionId && preview.status?.state === "not_installed")
      onSessionChange?.(undefined);
  }, [sessionId, onSessionChange, preview.status?.state]);
  if (preview.status?.state !== "ready")
    return (
      <BrowserPreviewSetupCard
        preview={preview}
        hostName={hostName}
        strings={strings}
        url={address ?? url}
        onOpenSettings={onOpenSettings}
      />
    );
  if (!address && !props.sessionId)
    return (
      <BrowserPreviewEmptyStart
        preview={preview}
        worktreePath={worktreePath}
        mobile={mobile}
        strings={strings}
        initialAddress={url}
        onOpen={(url) => {
          if (!props.onOpenUrl?.(url)) setAddress(url);
        }}
      />
    );
  return (
    <LivePreview
      {...props}
      preview={preview}
      initialUrl={address}
      onPageChange={(next, title) => {
        if (next) setAddress(next);
        props.onPageChange?.(next, title);
      }}
    />
  );
}

function LivePreview({
  preview,
  tabId,
  terminals,
  childrenOnHost,
  hostKey,
  hostName,
  worktreePath,
  strings: s,
  mobile,
  visible,
  colorScheme,
  initialUrl,
  sessionId,
  onRegisterBackHandler,
  onRegisterCloseHandler,
  onSessionChange,
  onPageChange,
  onClose,
  onOpenTerminal,
}: BrowserPreviewPaneProps & {
  preview: BrowserPreviewController;
  initialUrl?: string;
}) {
  const t = useUiTranslation();
  const shares = usePreviewShares()!;
  const sharing = shares.shares.some((item) => item.tabId === tabId);
  const [shareTrigger, setShareTrigger] = useState<HTMLButtonElement | null>(
    null,
  );
  const canvas = useRef<HTMLCanvasElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [mode, setMode] = useState<BrowserPreviewViewportMode>("auto");
  const preAgentMode = useRef<BrowserPreviewViewportMode | undefined>(
    undefined,
  );
  const [zoom, setZoom] = useState(1);
  const [page, setPage] = useState({
    url: initialUrl ?? "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  const [dialog, setDialog] = useState<PreviewEvent<"dialog">>();
  const [select, setSelect] = useState<PreviewEvent<"selectPopup">>();
  const [focus, setFocus] = useState<PreviewEvent<"focus">>();
  const [keyboard, setKeyboard] = useState(false);
  const [backRequested, setBackRequested] = useState(false);
  const [blocked, setBlocked] = useState<PreviewEvent<"blocked">>();
  const [notice, setNotice] = useState<string>();
  const [confirmClear, setConfirmClear] = useState(false);
  const [pasteFallback, setPasteFallback] = useState(false);
  const [copyFallback, setCopyFallback] = useState<string>();
  const copyRequest = useRef<string | undefined>(undefined);
  const [pageFailure, setPageFailure] = useState<PreviewFailure>();

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height)
        setArea({ width: Math.round(width), height: Math.round(height) });
    });
    observer.observe(areaRef.current!);
    return () => observer.disconnect();
  }, []);
  const touch = mode === "mobile" || (mode === "auto" && mobile);
  const { width: areaWidth, height: areaHeight } = area;
  const deviceScaleFactor = Math.min(
    2,
    (window.devicePixelRatio || 1) * Math.max(1, zoom),
  );
  const viewport = useMemo(() => {
    if (!areaWidth || !areaHeight) return;
    const width = mode === "auto" ? areaWidth : viewportWidths[mode];
    return {
      width,
      height: Math.round(areaHeight * Math.max(1, width / areaWidth)),
      mobile: touch,
      deviceScaleFactor,
    };
  }, [mode, areaWidth, areaHeight, touch, deviceScaleFactor]);

  function writeClipboard(text: string) {
    if (!text) return;
    void native.clipboardWrite(text).catch(() => setCopyFallback(text));
  }
  function message(event: BrowserPreviewServerMessage) {
    switch (event.type) {
      case "share":
        shares.updateTab(hostKey, tabId, event.share);
        if (!event.share && preAgentMode.current !== undefined) {
          setMode(preAgentMode.current);
          preAgentMode.current = undefined;
        }
        if (event.stoppedReason) {
          setBackRequested(false);
          notices.show({
            key: "preview-stop-" + tabId,
            text: t(
              event.stoppedReason === "user_took_over"
                ? "Sharing stopped. Check the page."
                : "Sharing stopped",
            ),
          });
        }
        break;
      case "agentViewport":
        if (preAgentMode.current === undefined) preAgentMode.current = mode;
        setMode(event.mode);
        setZoom(1);
        break;
      case "expired":
        shares.updateTab(hostKey, tabId);
        if (event.reason !== "idle") void preview.refresh();
        break;
      case "state": {
        setPage(event);
        if (!event.loading) setBackRequested(false);
        onPageChange?.(event.url, event.title);
        if (event.url !== page.url || (event.loading && !page.loading))
          setNotice(undefined);
        if (event.url !== page.url) {
          setBlocked(undefined);
          setKeyboard(false);
          setFocus(undefined);
          setSelect(undefined);
        }
        const error = event.error;
        if (!error) setPageFailure(undefined);
        else if (
          error.code.toLowerCase().includes("connection_refused") ||
          error.message === "net::ERR_CONNECTION_REFUSED"
        )
          setPageFailure({
            kind: "refused",
            address: compactPreviewAddress(error.address || event.url),
          });
        else setPageFailure({ kind: "failed", code: error.code });
        break;
      }
      case "blocked":
        setBlocked(event);
        break;
      case "dialog":
        setDialog(event);
        break;
      case "selectPopup":
        setSelect(event);
        break;
      case "notice":
        setNotice(s[event.kind]);
        break;
      case "focus":
        setFocus(event);
        setKeyboard(event.editable && mobile && !sharing);
        break;
      case "crashed":
        setPageFailure({ kind: "crashed" });
        break;
      case "copyResult":
        if (event.requestId === copyRequest.current) {
          copyRequest.current = undefined;
          writeClipboard(event.text);
        }
        break;
    }
  }
  const stream = useBrowserPreviewStream({
    hostKey,
    connected: preview.connected,
    visible,
    worktreePath,
    initialUrl,
    initialSessionId: sessionId,
    viewport,
    colorScheme,
    canvas,
    onMessage: message,
    onSessionChange,
    onAttach: (handle) => {
      setBackRequested(false);
      setPage({
        url: handle.url,
        canGoBack: handle.canGoBack,
        canGoForward: handle.canGoForward,
        loading: false,
      });
      onPageChange?.(handle.url, handle.title);
      setPageFailure(undefined);
      if (!handle.reattached) {
        shares.updateTab(hostKey, tabId);
        setBlocked(undefined);
        setDialog(undefined);
        setSelect(undefined);
        setFocus(undefined);
        setKeyboard(false);
        setNotice(undefined);
      }
    },
  });
  const { send, closeSession, frame } = stream;
  const active =
    stream.attached && preview.connected && visible && !stream.failure;
  const failure = stream.failure ?? pageFailure;
  const modal = !!(dialog || select);
  const worktreeSessions = (preview.status?.activeSessions ?? []).filter(
    (session) => session.worktreePath === worktreePath,
  );
  const clearWorktreeData = async () => {
    setConfirmClear(false);
    if (await preview.clearData(worktreePath)) onClose();
  };
  const restorePreviewFocus = () => {
    if (mobile) return;
    queueMicrotask(() => {
      areaRef.current
        ?.querySelector<HTMLElement>("textarea, canvas")
        ?.focus({ preventScroll: true });
    });
  };
  const sendAction: SendPreview = (command) => {
    if (!active) return;
    if (command.type === "dialogResponse") setDialog(undefined);
    else if (
      command.type === "chooseSelect" ||
      command.type === "dismissSelect"
    ) {
      setSelect(undefined);
      restorePreviewFocus();
    } else if (sharing && command.type !== "copySelection") {
      if (command.type !== "mouse" || command.action === "down")
        send({ type: "takeover" });
      return;
    }
    if (
      command.type === "navigate" ||
      command.type === "reload" ||
      command.type === "goBack" ||
      command.type === "goForward"
    ) {
      setPageFailure(undefined);
      setNotice(undefined);
    }
    send(command);
  };
  const dismissDialog = () =>
    dialog &&
    sendAction({
      type: "dialogResponse",
      dialogId: dialog.dialogId,
      accept: false,
    });
  const dismissSelect = () =>
    select && sendAction({ type: "dismissSelect", selectId: select.selectId });
  useWebBackDepth(
    active && mobile
      ? Number(!!dialog) +
          Number(!!select) +
          Number(pasteFallback) +
          Number(!!copyFallback) +
          Number(!!notice) +
          Number(keyboard) +
          Number(!!blocked) +
          Number(page.canGoBack && !backRequested)
      : 0,
  );
  const goBack = useEffectEvent(() => {
    if (!active) return false;
    if (dialog) dismissDialog();
    else if (select) dismissSelect();
    else if (pasteFallback) setPasteFallback(false);
    else if (copyFallback) setCopyFallback(undefined);
    else if (notice) setNotice(undefined);
    else if (keyboard) setKeyboard(false);
    else if (blocked) setBlocked(undefined);
    else if (page.canGoBack) {
      // The Host exposes canGoBack, not the number of pages. Consume one
      // browser history entry now, then restore it if another page remains.
      if (!sharing) setBackRequested(true);
      sendAction({ type: "goBack" });
    } else return false;
    return true;
  });
  useEffect(() => {
    if (!visible || !onRegisterBackHandler) return;
    onRegisterBackHandler(() => goBack());
    return () => onRegisterBackHandler(undefined);
  }, [onRegisterBackHandler, visible]);
  useEffect(() => {
    onRegisterCloseHandler?.(closeSession);
    return () => onRegisterCloseHandler?.(undefined);
  }, [onRegisterCloseHandler, closeSession]);

  function copy(address?: string) {
    if (address !== undefined) return writeClipboard(address);
    const requestId = randomUuid();
    copyRequest.current = requestId;
    sendAction({ type: "copySelection", requestId });
  }
  const pasteTarget = useRef<object>({});
  useLayoutEffect(() => {
    pasteTarget.current = {};
    setPasteFallback(false);
    copyRequest.current = undefined;
  }, [page.url, active, modal, sharing]);
  function paste() {
    const target = pasteTarget.current;
    void native.clipboardRead().then(
      (text) => {
        if (target === pasteTarget.current)
          sendAction({ type: "pasteText", text });
      },
      () => {
        if (target === pasteTarget.current) setPasteFallback(true);
      },
    );
  }
  const reconnecting =
    !preview.connected || (!stream.attached && !!frame && !stream.failure);
  return (
    <div className="relative isolate flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background text-foreground">
      {shareTrigger && sessionId && visible && (
        <BrowserPreviewShareDialog
          key={sessionId}
          hostKey={hostKey}
          hostName={hostName}
          worktreePath={worktreePath}
          sessionId={sessionId}
          terminals={terminals}
          childrenOnHost={childrenOnHost}
          defaultPermission={preview.status?.defaultAgentPermission}
          trigger={shareTrigger}
          onShare={(share) => shares.updateTab(hostKey, tabId, share)}
          onClose={() => setShareTrigger(null)}
        />
      )}
      <BrowserPreviewToolbar
        tabId={tabId}
        onShare={setShareTrigger}
        strings={s}
        mobile={mobile}
        disabled={!active || modal}
        url={page.url}
        loading={page.loading}
        canGoBack={page.canGoBack}
        canGoForward={page.canGoForward}
        mode={mode}
        onMode={(value) => {
          setMode(value);
          setZoom(1);
        }}
        zoom={zoom}
        onZoom={setZoom}
        send={sendAction}
        onKeyboard={() => setKeyboard((value) => !value)}
        onCopy={copy}
        onPaste={paste}
        onClear={() => {
          void preview.refresh().then((ok) => {
            if (ok) setConfirmClear(true);
          });
        }}
        onClose={() =>
          void closeSession()
            .catch(() => undefined)
            .then(onClose)
        }
      />
      {active && blocked && !modal && (
        <PreviewBlocked
          strings={s}
          send={sendAction}
          event={blocked}
          onDismiss={() =>
            setBlocked((current) =>
              current?.origin === blocked.origin ? undefined : current,
            )
          }
        />
      )}
      {preview.error !== undefined && (
        <StatusFeedback preview={preview} strings={s} />
      )}
      <div ref={areaRef} className="relative min-h-0 flex-1 overflow-hidden">
        <div
          className={
            reconnecting ? "absolute inset-0 opacity-40" : "absolute inset-0"
          }
        >
          <BrowserPreviewCanvas
            canvas={canvas}
            area={area}
            frame={frame}
            zoom={zoom}
            onZoom={setZoom}
            mobile={mobile}
            focusPoint={focus?.editable ? focus.rect : undefined}
            touch={touch}
            sharing={sharing}
            disabled={!active || !!failure || modal}
            send={sendAction}
            label={s.title}
            onCopy={copy}
            onPaste={paste}
          />
        </div>
        {failure?.kind === "failed" &&
        failure.code === "launch_failed" &&
        !reconnecting ? (
          <div className="absolute inset-0 flex overflow-auto bg-background p-4">
            <div className="m-auto max-w-sm text-sm">
              <LaunchError
                strings={s}
                preview={preview}
                onRetry={stream.reopen}
              />
            </div>
          </div>
        ) : reconnecting || failure ? (
          <PreviewRecovery
            strings={s}
            hostName={hostName}
            failure={reconnecting ? undefined : failure}
            onRetry={() =>
              stream.failure ? stream.reopen() : sendAction({ type: "reload" })
            }
            onOpenTerminal={onOpenTerminal}
          />
        ) : (
          !frame && (
            <AsyncState mode="loading" emptyTitle="" errorTitle={s.failed}>
              {null}
            </AsyncState>
          )
        )}
        {active &&
          (dialog ? (
            <PreviewDialog
              key={dialog.dialogId}
              event={dialog}
              strings={s}
              send={sendAction}
              onDismiss={dismissDialog}
            />
          ) : select ? (
            <PreviewSelect
              key={select.selectId}
              event={select}
              strings={s}
              send={sendAction}
              onDismiss={dismissSelect}
            />
          ) : null)}
      </div>
      {notice && (
        <PreviewNotice strings={s} onDismiss={() => setNotice(undefined)}>
          {notice}
        </PreviewNotice>
      )}
      {copyFallback && (
        <PreviewNotice strings={s} onDismiss={() => setCopyFallback(undefined)}>
          <Input
            autoFocus
            readOnly
            aria-label={s.copy}
            value={copyFallback}
            onFocus={(e) => e.currentTarget.select()}
          />
        </PreviewNotice>
      )}
      {active && pasteFallback && !modal && (
        <PreviewNotice strings={s} onDismiss={() => setPasteFallback(false)}>
          <Input
            autoFocus
            aria-label={s.paste}
            placeholder={s.paste}
            autoComplete="off"
            onPaste={(event) => {
              event.preventDefault();
              sendAction({
                type: "pasteText",
                text: event.clipboardData.getData("text/plain"),
              });
              setPasteFallback(false);
            }}
          />
        </PreviewNotice>
      )}
      {active && keyboard && !pasteFallback && !modal && !failure && (
        <PreviewKeyboard
          strings={s}
          send={sendAction}
          focus={focus}
          onDismiss={() => setKeyboard(false)}
        />
      )}
      <Dialog
        open={confirmClear && preview.connected && worktreeSessions.length > 0}
        onOpenChange={(open) => {
          if (!open) setConfirmClear(false);
        }}
      >
        <DialogContent aria-describedby={undefined} showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{s.confirmClear}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p>
              {t("This clears sign-in data and cookies and closes this tab.")}
            </p>
            <ul className="divide-y text-sm wrap-anywhere">
              {worktreeSessions.map((session) => (
                <li key={session.sessionId} className="py-2">
                  {session.clientLabel} {session.title}
                  <div className="font-mono text-xs">
                    {compactPreviewAddress(session.url)}
                  </div>
                </li>
              ))}
            </ul>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmClear(false)}>
              {s.cancel}
            </Button>
            <Button
              variant="destructive"
              disabled={preview.pending !== undefined}
              onClick={() => void clearWorktreeData()}
            >
              {s.forceClear}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
