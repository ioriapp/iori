import { useRef } from "react";
import {
  Dialog,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DialogContent,
  DialogHeader,
} from "../components/ui/dialog.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  CollapsibleChevron,
} from "../components/ui/collapsible.tsx";
import { useBatch, cancelBatch, confirmBatch, requiresStop } from "./batch.ts";
import { maintenanceTerminals } from "./terminals.ts";
import { HostMaintenanceWork } from "./HostMaintenanceDetails.tsx";
import type { Translate } from "../settings/shared.tsx";

export function StopDialog({
  t,
  onOpenTerminal,
  focusHeading,
}: {
  t: Translate;
  focusHeading: () => void;
  onOpenTerminal: (key: string, id: string) => void;
}) {
  const { dialog } = useBatch();
  const cancel = useRef<HTMLButtonElement>(null);
  if (!dialog) return null;
  const { plans, bulk } = dialog;
  const stops = plans.filter(requiresStop).map(({ item, plan }) => {
    const open = plan!.hasOpenTerminals && !plan!.canContinue;
    const terminals = open
      ? maintenanceTerminals.current[item.key]?.terminals.filter(
          (term) =>
            !term.cli &&
            (!term.state || term.state === "running") &&
            !plan!.targets.some((target) => target.id === term.id),
        )
      : [];
    const chats = plan!.targets.filter((target) => !target.command).length;
    const count = plan!.targets.length - chats + (terminals?.length ?? 0);
    const summary = [
      chats
        ? t(chats === 1 ? "1 conversation" : "{n} conversations").replace(
            "{n}",
            String(chats),
          )
        : null,
      count
        ? t(count === 1 ? "1 Terminal" : "{n} Terminals").replace(
            "{n}",
            String(count),
          )
        : open && !terminals?.length
          ? t("Open Terminals")
          : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return {
      item,
      plan: plan!,
      terminals,
      summary: summary
        ? t("{host} ({work})")
            .replace("{work}", summary)
            .replace("{host}", () => item.name)
        : item.name,
    };
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancelBatch();
      }}
    >
      <DialogContent
        frame="work-compact"
        className="sm:max-w-160 sm:w-[min(40rem,calc(100vw-2rem))]"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (dialog.trigger.disabled || !dialog.trigger.isConnected)
            focusHeading();
          else dialog.trigger.focus({ preventScroll: true });
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {t(bulk ? "Update all" : "Update iori Host")}
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {t(
              stops.length === 1
                ? "Running work on 1 Host will stop. AI conversations can resume after the update."
                : "Running work on {n} Hosts will stop. AI conversations can resume after the update.",
            ).replace("{n}", String(stops.length))}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex-1 content-start">
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button variant="ghost">
                <CollapsibleChevron />
                {t("Show details")}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="grid gap-5 pt-4 pb-2">
                {stops.map(({ item, plan, terminals, summary }) => (
                  <div key={item.key} className="grid gap-2 wrap-anywhere">
                    <strong>{summary}</strong>
                    <HostMaintenanceWork
                      plan={plan}
                      hostKey={item.key}
                      t={t}
                      onOpenTerminal={(key, id) => {
                        cancelBatch();
                        onOpenTerminal(key, id);
                      }}
                    />
                    {terminals?.map((term) => (
                      <div key={term.id}>{term.title || term.shell}</div>
                    ))}
                  </div>
                ))}
              </div>
            </CollapsibleContent>
          </Collapsible>
        </DialogBody>
        <DialogFooter className="shrink-0 md:flex-wrap">
          <Button ref={cancel} variant="outline" onClick={cancelBatch}>
            {t("Cancel")}
          </Button>
          {plans.length > stops.length && (
            <Button variant="outline" onClick={() => confirmBatch(true)}>
              {t("Update the rest without stopping")}
            </Button>
          )}
          <Button variant="destructive" onClick={() => confirmBatch(false)}>
            {t(bulk ? "Stop and update all" : "Stop and update")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
