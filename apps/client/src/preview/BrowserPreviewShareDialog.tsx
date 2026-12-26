import { useEffect, useRef, useState } from "react";
import type {
  BrowserPreviewAgentPermission,
  BrowserPreviewShareSummary,
  ChildSummary,
  ResultByMethod,
  TerminalSummary,
} from "@iori/protocol";
import { Button } from "../components/ui/button.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import { useUiTranslation } from "../components/use-ui-translation.ts";
import { connection } from "../connection.ts";
import {
  teamConversationTitle,
  withTerminalNumber,
} from "../terminal/terminal-disambiguation.ts";
import {
  previewAgents,
  previewPermissions,
} from "./browser-preview-helpers.ts";

type ShareInfo = ResultByMethod["browserPreview.shareInfo"];
const unavailable = {
  not_ready: "The page is not ready.",
  no_origin: "You can’t share this site.",
  already_shared: "This tab is already shared.",
  worktree_already_shared: "Another tab in this worktree is already shared.",
  error_page: "Error pages can’t be shared.",
} satisfies Record<NonNullable<ShareInfo["reason"]>, string>;

export function BrowserPreviewShareDialog({
  hostKey,
  hostName,
  worktreePath,
  sessionId,
  terminals,
  childrenOnHost,
  defaultPermission,
  onShare,
  onClose,
  trigger,
}: {
  hostKey: string;
  hostName: string;
  worktreePath: string;
  sessionId: string;
  terminals: TerminalSummary[];
  childrenOnHost: ChildSummary[];
  defaultPermission?: BrowserPreviewAgentPermission;
  onShare: (share: BrowserPreviewShareSummary) => void;
  onClose: () => void;
  trigger: HTMLButtonElement | null;
}) {
  const t = useUiTranslation();
  const agents = previewAgents(terminals, worktreePath);
  const [selected, setSelected] = useState(() =>
    agents.length === 1 ? agents[0].id : undefined,
  );
  const terminalId = agents.find((item) => item.id === selected)?.id;
  const [permission, setPermission] = useState(defaultPermission ?? "view");
  const [includePriorErrors, setIncludePriorErrors] = useState(false);
  const [info, setInfo] = useState<ShareInfo>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let current = true;
    void connection
      .requestHost(hostKey, "browserPreview.shareInfo", { sessionId })
      .catch(() => undefined)
      .then((response) => {
        if (!current) return;
        if (response?.ok) setInfo(response.result);
        else setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [hostKey, sessionId, attempt]);

  async function start() {
    if (!info?.canShare || !terminalId || pending || failed) return;
    setPending(true);
    const response = await connection
      .requestHost(hostKey, "browserPreview.startShare", {
        sessionId,
        terminalId,
        permission,
        includePriorErrors,
        expectedOrigin: info.origin,
        expectedPageGeneration: info.pageGeneration,
      })
      .catch(() => undefined);
    if (response?.ok) {
      onShare(response.result.share);
      onClose();
    } else {
      setPending(false);
      setFailed(true);
    }
  }
  const error = failed
    ? "Could not start sharing."
    : info && !info.canShare
      ? unavailable[info.reason ?? "not_ready"]
      : undefined;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        className="dialog-top [--dialog-min-height:30rem]"
        aria-describedby={undefined}
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          trigger?.focus({ preventScroll: true });
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("Share this tab with an Agent?")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="grid-cols-1 [overflow-wrap:anywhere]">
          <div className="grid min-w-0 gap-1">
            <div>
              {hostName} · {worktreePath}
            </div>
            {info?.origin && (
              <code dir="ltr" className="select-text font-mono font-semibold">
                {info.origin}
              </code>
            )}
          </div>
          {!info && !failed && <div role="status">{t("Loading")}</div>}
          {info?.canShare && (
            <>
              <fieldset disabled={pending} className="min-w-0">
                <legend className="font-medium">{t("Agent")}</legend>
                {!agents.length && (
                  <p>{t("Start an agent in this worktree.")}</p>
                )}
                {agents.map((agent) => {
                  const child = childrenOnHost.find(
                    (entry) => entry.terminalId === agent.id,
                  );
                  const name = agent.cli!.name;
                  const number = agents.some(
                    (other) =>
                      other.id !== agent.id && other.cli?.name === name,
                  )
                    ? agent.displayNumber
                    : undefined;
                  const title =
                    child?.title ||
                    teamConversationTitle(agent) ||
                    agent.teamName;
                  return (
                    <label
                      key={agent.id}
                      className="flex min-h-8 items-center gap-2 mobile:min-h-[44px]"
                    >
                      <input
                        type="radio"
                        name="preview-agent"
                        value={agent.id}
                        checked={agent.id === terminalId}
                        onChange={() => setSelected(agent.id)}
                        className="shrink-0 accent-primary"
                      />
                      <span>
                        {[
                          withTerminalNumber(name, number),
                          child?.role,
                          title !== name && title,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </label>
                  );
                })}
              </fieldset>
              <fieldset
                disabled={pending}
                className="flex min-w-0 flex-wrap gap-x-4"
              >
                <legend className="font-medium">{t("Permission")}</legend>
                {(["view", "control"] as const).map((value) => (
                  <label
                    key={value}
                    className="flex min-h-8 items-center gap-2 mobile:min-h-[44px]"
                  >
                    <input
                      type="radio"
                      name="preview-permission"
                      value={value}
                      checked={permission === value}
                      onChange={() => setPermission(value)}
                      className="accent-primary"
                    />
                    {t(previewPermissions[value])}
                  </label>
                ))}
              </fieldset>
              {info.priorErrors.length > 0 && (
                <div>
                  <label className="flex min-h-8 items-center gap-2 mobile:min-h-[44px]">
                    <Checkbox
                      disabled={pending}
                      checked={includePriorErrors}
                      onCheckedChange={(checked) =>
                        setIncludePriorErrors(checked === true)
                      }
                    />
                    {t(
                      "Include recent errors before sharing ({count})",
                    ).replace("{count}", String(info.priorErrors.length))}
                  </label>
                  <ul className="max-h-32 divide-y overflow-auto font-mono text-xs select-text">
                    {info.priorErrors.map((item) => (
                      <li key={item.id} className="py-1">
                        {[
                          item.method,
                          item.url,
                          item.status,
                          item.source,
                          item.message,
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p>
                {t(
                  "Ends automatically after 15 minutes. Interacting with the page stops sharing.",
                )}
              </p>
              <p>
                {permission === "control"
                  ? t(
                      "The agent can act on this site using your signed-in account. Page contents (including off-screen and embedded content) and shared errors may be sent to the AI service. Share only pages you trust.",
                    )
                  : t(
                      "The agent can inspect this site using your signed-in account. Page contents (including off-screen and embedded content) and shared errors may be sent to the AI service. Share only pages you trust.",
                    )}
              </p>
            </>
          )}
        </DialogBody>
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 text-status-failed-text"
          >
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {t(error)}
            </span>
            <Button
              variant="outline"
              className="mobile:min-h-[44px]"
              onClick={() => {
                setFailed(false);
                setIncludePriorErrors(false);
                setInfo(undefined);
                setAttempt((count) => count + 1);
              }}
            >
              {t("Retry")}
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button
            ref={cancel}
            disabled={pending}
            variant="outline"
            className="mobile:min-h-[44px]"
            onClick={onClose}
          >
            {t("Cancel")}
          </Button>
          <Button
            className="mobile:min-h-[44px]"
            disabled={!info?.canShare || !terminalId || failed}
            pending={pending}
            onClick={() => void start()}
          >
            {t("Share")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
