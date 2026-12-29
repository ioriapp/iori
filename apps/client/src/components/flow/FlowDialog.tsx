import { type ComponentProps, useEffect, useRef, type ReactNode } from "react";
import { Button } from "../ui/button.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog.tsx";
import { rich } from "./Notice.tsx";

export type FooterSpec = {
  focusCancel?: boolean;
  note?: string;
  cancel?: string;
  cancelDisabled?: boolean;
  primary?: string | null;
  primaryDisabled?: boolean;
  primaryOutline?: boolean;
  secondary?: { label: string; variant?: "destructive"; onClick: () => void };
  onCancel?: () => void;
  onPrimary?: () => void;
};

export function FlowDialog({
  kind,
  title,
  description,
  fields,
  panel,
  footer,
  t,
  names,
  open = true,
  onOpenChange,
}: {
  kind: "setup" | "uninstall";
  title: string;
  description?: ReactNode;
  fields?: ReactNode;
  panel: ReactNode;
  footer: FooterSpec;
  t: (key: string) => string;
  names?: readonly string[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open && footer.focusCancel) cancelRef.current?.focus();
  }, [open, footer.focusCancel]);
  const variant = footer.primaryOutline
    ? "outline"
    : kind === "uninstall"
      ? "destructive"
      : "default";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FlowContent
        kind={kind}
        {...(!description && { "aria-describedby": undefined })}
        className="[word-break:auto-phrase] [&_code]:[font-variant-ligatures:none] [&_pre]:[font-variant-ligatures:none]"
        data-iori-view={
          kind === "setup" ? "host-setup" : "host-maintenance-confirmation"
        }
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          if (footer.focusCancel) {
            event.preventDefault();
            cancelRef.current?.focus();
          }
        }}
      >
        <DialogHeader className="min-w-0 pr-0">
          <DialogTitle>{title}</DialogTitle>
          {description && (
            <DialogDescription className="min-h-[1lh] wrap-anywhere">
              {rich(description, names)}
            </DialogDescription>
          )}
        </DialogHeader>
        {kind === "setup" && fields && <div>{fields}</div>}
        <DialogBody className="gap-3 has-[>[data-iori-view=host-progress]]:grid-rows-1">
          {panel}
        </DialogBody>
        <DialogFooter className="flex-wrap items-center max-md:items-stretch">
          {footer.note && (
            <span
              className="mr-auto text-xs text-muted-foreground max-md:order-99 max-md:mr-0 max-md:text-center"
              role="status"
            >
              {footer.note}
            </span>
          )}
          <Button
            data-iori-action={
              kind === "setup" ? "ssh-cancel" : "host-maintenance-close"
            }
            ref={cancelRef}
            variant="outline"
            disabled={footer.cancelDisabled}
            onClick={footer.onCancel}
          >
            {footer.cancel ?? t("Cancel")}
          </Button>
          {footer.secondary && (
            <Button
              data-iori-action="host-uninstall-without-ssh"
              variant={footer.secondary.variant ?? "outline"}
              onClick={footer.secondary.onClick}
            >
              {footer.secondary.label}
            </Button>
          )}
          {footer.primary !== null && (
            <Button
              data-iori-action={
                kind === "setup" ? "setup-submit" : "host-maintenance-confirm"
              }
              variant={variant}
              disabled={footer.primaryDisabled}
              onClick={footer.onPrimary}
            >
              {footer.primary ?? t(kind === "setup" ? "Install" : "Uninstall")}
            </Button>
          )}
        </DialogFooter>
      </FlowContent>
    </Dialog>
  );
}

export { FlowDialog as DialogShell };

function FlowContent({
  kind,
  ...props
}: Omit<ComponentProps<typeof DialogContent>, "frame"> & {
  kind: "setup" | "uninstall";
}) {
  return kind === "setup" ? (
    <DialogContent {...props} frame="work-tall" />
  ) : (
    <DialogContent {...props} frame="work" />
  );
}
