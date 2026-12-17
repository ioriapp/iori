import { translator } from "../i18n.ts";
import { useEffect, useState } from "react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";

export type CiCancelDialogProps = {
  runName?: string;
  locale: string;
  busy?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
};

export function CiCancelDialog({
  runName,
  locale,
  busy = false,
  onOpenChange,
  onConfirm,
}: CiCancelDialogProps) {
  const t = translator(locale);
  const [localBusy, setLocalBusy] = useState(false);

  useEffect(() => {
    if (runName !== undefined) {
      setLocalBusy(false);
    }
  }, [runName]);

  const submitting = busy || localBusy;

  const confirm = async () => {
    if (runName === undefined || submitting) return;
    setLocalBusy(true);
    try {
      await onConfirm();
    } finally {
      setLocalBusy(false);
    }
  };

  const title = runName
    ? t("Cancel {name}?").replace("{name}", () => runName)
    : t("Cancel this workflow?");

  const description = t(
    "This requests cancellation of the workflow. Some jobs may continue running.",
  );

  return (
    <Dialog
      open={runName !== undefined}
      onOpenChange={(next) => {
        if (!next && !submitting) onOpenChange(false);
      }}
    >
      <DialogContent
        data-iori-dialog="ci-cancel"
        showCloseButton={false}
        className="max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 max-md:p-4 sm:max-w-md"
      >
        <DialogHeader className="pr-0">
          <DialogTitle className="[overflow-wrap:anywhere]">
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            autoFocus
            disabled={submitting}
            className="max-md:min-h-11 max-md:w-full max-md:text-sm"
            onClick={() => onOpenChange(false)}
          >
            {t("Keep running")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            pending={submitting}
            data-iori-action="ci-cancel-confirm"
            className="max-md:min-h-11 max-md:w-full max-md:text-sm"
            onClick={() => void confirm()}
          >
            {t("Cancel workflow")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
