import {
  FinalScreenView,
  type FinalScreenOptions,
} from "../terminal/FinalScreenView.tsx";
import type { TerminalInputPreferences } from "../terminal/TerminalPane.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";

export type ScreenOptions = FinalScreenOptions & {
  inputPreferences?: TerminalInputPreferences;
};

type DialogProps = {
  hostKey: string;
  terminalId: string;
  display: ScreenOptions;
  t: (key: string) => string;
  onClose: () => void;
};

export function PreviousParentScreen(props: DialogProps) {
  return <FinalScreenDialog {...props} previousParent />;
}

export function FinalScreenDialog({
  hostKey,
  terminalId,
  display,
  t,
  onClose,
  previousParent = false,
}: DialogProps & { previousParent?: boolean }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-iori-view={
          previousParent ? "previous-parent" : "child-final-screen"
        }
        aria-describedby={undefined}
        className="dialog-full-screen flex h-[90dvh] flex-col gap-3 overflow-hidden p-3 sm:max-w-[90vw]"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle className="text-sm">
            {t(
              previousParent
                ? "Previous session’s final screen"
                : "Final screen",
            )}{" "}
            · {t("Read-only")}
          </DialogTitle>
        </DialogHeader>
        <FinalScreenView
          key={JSON.stringify([hostKey, terminalId])}
          {...display}
          hostKey={hostKey}
          terminalId={terminalId}
          previousParent={previousParent}
          t={t}
          visible
          dialog
        />
        <DialogFooter className="shrink-0">
          <Button
            type="button"
            variant="outline"
            className="max-md:min-h-11 max-md:w-full"
            onClick={onClose}
          >
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
