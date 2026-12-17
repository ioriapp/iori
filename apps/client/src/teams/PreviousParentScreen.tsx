import { useEffect, useState, type ComponentProps } from "react";
import type { TerminalSummary, TerminalWindowsPty } from "@iori/protocol";
import { connection } from "../connection.ts";
import { randomUuid } from "../random-uuid.ts";
import { TerminalPane } from "../terminal/TerminalPane.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import { AsyncState } from "../components/AsyncState.tsx";
import type { OpenFile } from "../workspace-panel.tsx";

export type ScreenOptions = Pick<
  ComponentProps<typeof TerminalPane>,
  | "foreground"
  | "mobile"
  | "fontSize"
  | "fontFamily"
  | "onFontSize"
  | "rightClick"
  | "linkOpen"
  | "accessoryLayout"
  | "inputPreferences"
> & { onOpenFile: (hostKey: string, file: OpenFile) => void };

export function PreviousParentScreen({
  hostKey,
  terminalId,
  display,
  t,
  onClose,
}: {
  hostKey: string;
  terminalId: string;
  display: ScreenOptions;
  t: (key: string) => string;
  onClose: () => void;
}) {
  const [viewId] = useState(() => randomUuid());
  const [screen, setScreen] = useState<{
    terminal: TerminalSummary;
    windowsPty?: TerminalWindowsPty;
  }>();
  const [status, setStatus] = useState<"loading" | "error" | "empty">(
    "loading",
  );
  const [revision, setRevision] = useState(0);
  const connectionId = connection.connectionIdOf(hostKey);

  useEffect(() => {
    let active = true;
    setScreen(undefined);
    setStatus("loading");
    void connection
      .requestHost(hostKey, "terminal.list", {})
      .then((result) => {
        if (!active) return;
        if (!result?.ok) {
          setStatus("error");
          return;
        }
        const terminal = result.result.terminals.find(
          (item) => item.id === terminalId && item.teamPreviousParent,
        );
        if (terminal)
          setScreen({ terminal, windowsPty: result.result.windowsPty });
        else setStatus("empty");
      })
      .catch(() => {
        if (active) setStatus("error");
      });
    return () => {
      active = false;
    };
  }, [hostKey, terminalId, revision, connectionId]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-iori-view="previous-parent"
        aria-describedby={undefined}
        className="dialog-full-screen flex h-[90dvh] flex-col gap-3 overflow-hidden p-3 sm:max-w-[90vw]"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle className="text-sm">
            {t("Previous session’s final screen")} · {t("Read-only")}
          </DialogTitle>
        </DialogHeader>
        <AsyncState
          mode={screen ? "ready" : status}
          t={t}
          emptyTitle={t("This session’s final screen is no longer available.")}
          errorTitle={t("Could not load the previous session’s screen.")}
          onRetry={() => setRevision((value) => value + 1)}
        >
          {screen && (
            <TerminalPane
              {...display}
              {...screen}
              onOpenFile={(file) => display.onOpenFile(hostKey, file)}
              t={t}
              viewId={viewId}
              hostKey={hostKey}
              connectionId={connectionId ?? ""}
              connected={Boolean(connectionId)}
              child
              visible
              claimSizeOnOpen={false}
              onCloseTerminal={onClose}
              onBackHandler={() => {}}
              onResume={async () => false}
              onFocusConsumed={() => false}
              onOpenClaimConsumed={() => {}}
              onClosed={() => {}}
              onInputPreferences={() => {}}
            />
          )}
        </AsyncState>
        <div className="flex shrink-0 justify-end">
          <Button
            type="button"
            variant="outline"
            className="max-md:min-h-11 max-md:w-full"
            onClick={onClose}
          >
            {t("Close")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
