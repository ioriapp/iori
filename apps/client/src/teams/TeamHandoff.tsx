import { useState, useRef, useEffect, type ReactNode } from "react";
import type {
  Candidate,
  TeamHandoffResult,
  TerminalSummary,
} from "@iori/protocol";
import { ChevronRight } from "lucide-react";
import { connection } from "../connection.ts";
import { notices } from "../notices.ts";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../components/ui/collapsible.tsx";
import { Textarea } from "../components/ui/textarea.tsx";
import { Label } from "../components/ui/label.tsx";
import { parentStateLabel } from "../navigation/types.ts";
import { terminalTitle } from "../workspace-panel.tsx";
import type { UpdateTerminalInputPreferences } from "../terminal/TerminalPane.tsx";
import { candidate } from "./team-data.ts";
import { HandoffSettings } from "./HandoffSettings.tsx";
import {
  PreviousParentScreen,
  type ScreenOptions,
} from "./PreviousParentScreen.tsx";
import {
  SessionContext,
  type Target,
  type Actions,
} from "./ParentSessionMenuItems.tsx";

type SessionProps = {
  t: (key: string) => string;
  language: string;
  display: ScreenOptions;
  onInputPreferences: UpdateTerminalInputPreferences;
  onHandedOff: (host: string, result: TeamHandoffResult) => void;
  loadTerminals: (host: string) => Promise<void>;
};

export function TeamSessions({
  children,
  hosts,
  terminalLists,
  ...props
}: Pick<Actions, "hosts" | "terminalLists"> &
  SessionProps & { children: ReactNode }) {
  const [previous, showPrevious] = useState<Target>();
  const [active, setActive] = useState<string>();
  // Closing a progress dialog only hides it. Retain the same request and its
  // fields for retry while the user continues working on another conversation.
  const [forms, setForms] = useState<Target[]>([]);
  const open = (target: Target) => {
    notices.dismiss("handoff:" + target.key);
    setForms((current) =>
      current.some((item) => item.key === target.key)
        ? current
        : [...current, target],
    );
    setActive(target.key);
  };
  return (
    <SessionContext.Provider
      value={{ hosts, terminalLists, open, showPrevious }}
    >
      {children}
      {forms.map((target) => (
        <HandoffDialog
          key={target.key}
          {...props}
          target={target}
          latest={terminalLists[target.host.publicKey]?.terminals.find(
            (item) =>
              !item.teamChild &&
              item.teamConversation === target.terminal.teamConversation,
          )}
          visible={active === target.key}
          onShow={() => open(target)}
          onHide={() => setActive(undefined)}
          onRemove={() => {
            setForms((current) =>
              current.filter((item) => item.key !== target.key),
            );
            setActive((current) =>
              current === target.key ? undefined : current,
            );
          }}
        />
      ))}
      {previous?.terminal.previousParentTerminalId && (
        <PreviousParentScreen
          hostKey={previous.host.publicKey}
          terminalId={previous.terminal.previousParentTerminalId}
          display={props.display}
          t={props.t}
          onClose={() => showPrevious(undefined)}
        />
      )}
    </SessionContext.Provider>
  );
}

function HandoffDialog({
  target,
  latest,
  t,
  language,
  display,
  onInputPreferences,
  onHandedOff,
  loadTerminals,
  visible,
  onHide,
  onShow,
  onRemove,
}: SessionProps & {
  target: Target;
  latest?: TerminalSummary;
  visible: boolean;
  onHide: () => void;
  onShow: () => void;
  onRemove: () => void;
}) {
  const { host, terminal } = target;
  const hostKey = host.publicKey;
  const saved = display.inputPreferences?.terminals?.[hostKey]?.[terminal.id];
  const [note, setNote] = useState(saved?.handoffNote ?? "");
  const [initial, setInitial] = useState<Candidate>();
  const [changes, setChanges] = useState<Partial<Candidate>>({});
  const item = initial && { ...initial, ...changes };
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string>();
  const loading = !initial && !error;
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const showing = useRef(visible);
  showing.current = visible;
  const current = latest ?? terminal;
  const replaced = current.id !== terminal.id;
  const running =
    !current.cliResumePending &&
    current.state !== "exited" &&
    current.state !== "error";
  const title = current.teamGoal?.trim() || terminalTitle(current.title);
  const cliName =
    item &&
    (item.cliName ||
      (item.cli === terminal.cli?.id ? terminal.cli.name : item.cli));
  const state =
    parentStateLabel(current, t, Date.now()) ??
    t(running ? "Running" : "Stopped");
  const noticeKey = "handoff:" + target.key;

  useEffect(() => {
    if (!loading || replaced || !terminal.teamConversation) return;
    let cancelled = false;
    void connection
      .requestHost(hostKey, "teams.handoffCandidate", {
        conversationId: terminal.teamConversation,
      })
      .catch(() => undefined)
      .then((result) => {
        if (cancelled) return;
        if (result?.ok) setInitial(result.result);
        else if (result?.error.code === "invalid_request") {
          // Hosts without this request only supply the current parent.
          setInitial(
            terminal.teamParentCandidate ??
              candidate(terminal.cli?.id ?? "", "", terminal.cli?.name),
          );
        } else {
          setError(
            result
              ? "Could not start the handoff."
              : "Could not connect to the Host. Check the connection, then try again.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [hostKey, terminal, loading, replaced]);

  useEffect(() => {
    if (replaced && (pending || !visible)) {
      sending.current = false;
      if (!visible) notices.dismiss(noticeKey);
      onRemove();
    }
  }, [replaced, pending, visible, noticeKey, onRemove]);

  const close = () => {
    if (pending) {
      showing.current = false;
      onHide();
      return;
    }
    if (!replaced && (saved?.handoffNote ?? "") !== note)
      onInputPreferences((value) => {
        const entries = value.terminals?.[hostKey];
        return {
          ...value,
          terminals: {
            ...value.terminals,
            [hostKey]: {
              ...entries,
              [terminal.id]: {
                ...entries?.[terminal.id],
                handoffNote: note || undefined,
              },
            },
          },
        };
      });
    onRemove();
  };

  const submit = async () => {
    if (!terminal.teamConversation || sending.current || replaced) return;
    if (!item) {
      // Retry loading the settings before asking the user to confirm them.
      setError(undefined);
      return;
    }
    sending.current = true;
    setPending(true);
    setError(undefined);
    let failure = "Could not start the handoff.";
    try {
      const result = await connection.requestHost(hostKey, "team.handoff", {
        conversationId: terminal.teamConversation,
        expectedTerminalId: terminal.id,
        // Keep the confirmed settings even if the Team changed in the meantime.
        candidate: item,
        ...(note ? { note } : {}),
      });
      if (result?.ok) {
        onHandedOff(hostKey, result.result);
        onRemove();
        return;
      }
      if (result?.error.code === "file_conflict") {
        void loadTerminals(hostKey);
      } else if (result && result.error.code !== "invalid_request") {
        failure = "Could not start the new session.";
      }
    } catch {
      failure =
        "Could not connect to the Host. Check the connection, then try again.";
    }
    if (!sending.current) return;
    sending.current = false;
    setPending(false);
    setError(failure);
    if (!showing.current)
      notices.show({
        key: noticeKey,
        title: title || terminal.teamName,
        text: t(failure),
        persistent: true,
        action: { label: t("Details"), run: onShow },
      });
  };

  return (
    <Dialog
      open={visible}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        data-iori-view="team-handoff"
        className="dialog-top [--dialog-min-height:32rem] overflow-hidden sm:max-w-[680px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => {
          if (event.isComposing) event.preventDefault();
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {t(
              replaced
                ? "The orchestrator has already switched to a new session."
                : "Hand off the orchestrator’s work to a new session?",
            )}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="grid-cols-[minmax(0,1fr)] gap-3 leading-relaxed [overflow-wrap:anywhere]">
          <DialogDescription asChild>
            <div className="grid gap-1 border-b border-border pb-3 text-xs">
              <span>
                {host.hostName} / {current.worktreePath ?? current.cwd}
              </span>
              <span>
                {current.teamName} ·{" "}
                {new Date(
                  current.teamConversationStartedAt ?? current.createdAt,
                ).toLocaleString(language)}
              </span>
              <strong className="text-sm font-medium text-foreground">
                {title}
              </strong>
              <span>
                {current.cli?.name ?? current.teamParentCandidate?.cliName} ·{" "}
                {state}
              </span>
            </div>
          </DialogDescription>
          {!replaced && (
            <>
              <div className="grid gap-1.5 text-sm [word-break:auto-phrase]">
                {running && (
                  <p>
                    {t(
                      "The current orchestrator will stop. Any response in progress will be interrupted.",
                    )}
                  </p>
                )}
                {(current.cliStatus?.state === "waiting" || saved?.draft) && (
                  <p>
                    {t(
                      "The orchestrator’s pending approvals, questions and unsent input won’t carry over.",
                    )}
                  </p>
                )}
                <p>
                  {t(
                    "The Plan and Task records will be kept. Running children will keep working and waiting children will keep waiting.",
                  )}
                </p>
                {loading && <p role="status">{t("Loading")}</p>}
                {cliName && (
                  <p>
                    {t(
                      "The Plan, a summary of the children’s work, the locations of report and question files, and your note will be sent to {cli}. The full conversation won’t be sent.",
                    ).replace("{cli}", () => cliName)}
                  </p>
                )}
                {current.previousParentTerminalId && (
                  <p>
                    {t("The previous session’s final screen will be deleted.")}
                  </p>
                )}
              </div>
              <Collapsible
                open={expanded}
                onOpenChange={setExpanded}
                disabled={pending || !item}
              >
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-ml-2 px-2 text-sm max-md:min-h-11 data-[state=open]:[&>svg]:rotate-90"
                    data-iori-action="handoff-settings"
                    disabled={pending || !item}
                  >
                    <ChevronRight aria-hidden="true" />
                    {t("Execution settings")}
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent
                  className="grid gap-2 pt-1 text-xs text-muted-foreground"
                  inert={pending}
                >
                  <p>{t("Changes apply only to the new session.")}</p>
                  {item && (
                    <HandoffSettings
                      host={host}
                      item={item}
                      cliChanged={item.cli !== initial?.cli}
                      onChange={(change) =>
                        setChanges((previous) => ({ ...previous, ...change }))
                      }
                      language={language}
                      t={t}
                    />
                  )}
                </CollapsibleContent>
              </Collapsible>
              <div className="grid gap-2">
                <Label htmlFor="handoff-note">{t("Note (optional)")}</Label>
                <Textarea
                  id="handoff-note"
                  data-iori-field="handoff-note"
                  className="max-h-48"
                  maxLength={16000}
                  disabled={pending}
                  value={note}
                  onChange={(event) => setNote(event.currentTarget.value)}
                />
              </div>
            </>
          )}
        </DialogBody>
        {!replaced && error && (
          <p className="m-0 text-status-failed-text" role="alert">
            {t(error)}
          </p>
        )}
        {pending && !replaced && (
          <p className="text-xs text-muted-foreground" role="status">
            {t("The handoff will continue if you close this dialog.")}
          </p>
        )}
        <DialogFooter className="shrink-0">
          <Button ref={cancel} variant="outline" type="button" onClick={close}>
            {t(pending || replaced ? "Close" : "Cancel")}
          </Button>
          {!replaced && (
            <Button
              type="button"
              data-iori-action="handoff-confirm"
              disabled={pending || loading}
              aria-busy={pending || loading}
              onClick={() => void submit()}
            >
              {t(
                pending
                  ? "Handing off"
                  : error
                    ? "Retry"
                    : running
                      ? "Stop and hand off"
                      : "Hand off",
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
