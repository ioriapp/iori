import { native } from "../native.ts";
import { translator } from "../i18n.ts";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Download, Upload } from "lucide-react";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { ReadingError } from "../reading/ReadingError.tsx";
import type { MenuAction } from "../reading/PathMenu.tsx";
import type { ReadingTransport } from "../reading/transport.ts";
import { formatBytes } from "../reading/format.ts";
import { fileTransfers, failureFolder, zipName } from "./transfers.ts";
import { parentOf } from "./tree-anchor.ts";

const zipStatus = {
  creating: "Creating ZIP file",
  downloading: "Downloading",
  reconnecting: "Reconnecting…",
  saving: "Saving",
  saved: native.isProductWeb ? "Download started" : "Saved",
};

/** The app owns this dialog; closing a Files View cannot answer it or cancel IO. */
export function FileTransferDialogs() {
  const { confirmation } = useSyncExternalStore(
    fileTransfers.subscribe,
    fileTransfers.getSnapshot,
  );
  useEffect(() => fileTransfers.start(), []);
  const t = translator(confirmation?.locale ?? "");
  return (
    <Dialog
      open={Boolean(confirmation)}
      onOpenChange={(open) => {
        if (!open) confirmation?.answer(false);
      }}
    >
      <DialogContent
        data-iori-dialog="files-replace"
        className="mobile:[&_[data-slot=dialog-close]]:size-11 [@media(pointer:coarse)]:[&_[data-slot=dialog-close]]:size-11"
      >
        <DialogHeader>
          <DialogTitle>{t("Replace files")}</DialogTitle>
          <DialogDescription>
            {t("Files with the same names already exist.")}
            {confirmation && (
              <span className="my-2 block [overflow-wrap:anywhere]">
                {t("Destination on {host}").replace(
                  "{host}",
                  () => confirmation.hostLabel,
                )}
                <code className="block text-xs">
                  {confirmation.destination}
                </code>
              </span>
            )}
            {t(
              "Canceling stops the entire upload, including files with different names.",
            )}
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-[45dvh] space-y-1 overflow-auto text-xs text-foreground [overflow-wrap:anywhere]">
          {confirmation?.names.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => confirmation?.answer(false)}>
            {t("Cancel")}
          </Button>
          <Button
            data-iori-action="files-put-replace"
            onClick={() => confirmation?.answer(true)}
          >
            {t("Replace")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
export function useFileUploads(
  transport: ReadingTransport,
  host: string,
  hostLabel: string,
  root: string,
  locale: string,
  standalone: boolean,
) {
  const t = translator(locale);
  const snapshot = useSyncExternalStore(
    fileTransfers.subscribe,
    fileTransfers.getSnapshot,
  );
  const inView = (item: { host: string; root: string; kind: string }) =>
    item.host === host &&
    item.root === root &&
    (!standalone || item.kind !== "zip");
  const transfers = snapshot.transfers.filter(inView);
  const failures = snapshot.failures.filter(inView);
  const input = useRef<HTMLInputElement>(null);
  const directory = useRef("");
  const put = (files: File[], folder: string) => {
    directory.current = folder;
    fileTransfers.put(transport, host, hostLabel, root, locale, files, folder);
  };
  const choose = (folder: string) => {
    directory.current = folder;
    input.current?.click();
  };
  const save = (path: string) =>
    fileTransfers.save(transport, host, root, locale, path);
  const zip = (path: string) =>
    void fileTransfers.zip(transport, host, root, locale, path);
  const folderActions = (folder: string, allowZip: boolean): MenuAction[] => {
    const actions: MenuAction[] = [
      {
        label: t("Upload files…"),
        icon: <Upload aria-hidden="true" />,
        action: "files-put",
        run: () => choose(folder),
      },
    ];
    if (allowZip)
      actions.push({
        label: t("Download as ZIP…"),
        icon: <Download aria-hidden="true" />,
        action: "files-zip",
        disabled: fileTransfers.isZipping(host, root, folder),
        run: () => zip(folder),
      });
    return actions;
  };
  const controls = (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-iori-field="files-put"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length) put(files, directory.current);
        }}
      />
      {failures.map((failure) => {
        const dismiss = () => fileTransfers.clearFailure(failure);
        if (failure.retryable === false)
          return (
            <ReadingError
              key={failure.kind}
              retryLabel={t("Close")}
              action="files-transfer-error-dismiss"
              onRetry={dismiss}
            >
              {failure.message}
            </ReadingError>
          );
        return (
          <ReadingError
            key={JSON.stringify([failure.kind, failure.path, failure.message])}
            retryLabel={t("Retry")}
            action="files-transfer-error-retry"
            onRetry={() => {
              dismiss();
              if (failure.kind === "save") save(failure.path);
              else if (failure.kind === "zip") zip(failure.path);
              else choose(failureFolder(failure));
            }}
            dismissLabel={t("Close")}
            dismissAction="files-transfer-error-dismiss"
            onDismiss={dismiss}
          >
            {failure.message}
            <span className="block text-muted-foreground [overflow-wrap:anywhere]">
              {failure.errorPath || failure.path || zipName(root, "")}
            </span>
          </ReadingError>
        );
      })}
      {transfers.map((transfer) => {
        const archive = transfer.kind === "zip" ? transfer : undefined;
        if (archive?.phase === "choosing") return null;
        const name = archive
          ? zipName(root, archive.path)
          : transfer.path.split("/").at(-1)!;
        const parent = archive && parentOf(archive.path);
        const saved = archive?.phase === "saved";
        const saving = archive?.phase === "saving";
        const size =
          !archive || archive.phase === "downloading"
            ? transfer.size
            : undefined;
        const status = archive ? [t(zipStatus[archive.phase])] : [];
        if (size !== undefined) {
          const percent = size
            ? Math.floor((transfer.written / size) * 100)
            : 0;
          status.push(`${formatBytes(size, locale)} · ${percent}%`);
        }
        if (saved && archive.excluded > 0)
          status.push(
            t("{count} excluded").replace(
              "{count}",
              archive.excluded.toLocaleString(locale),
            ),
          );
        return (
          <div
            className="flex items-center gap-2 border-t border-border bg-background px-2.5 py-2"
            key={transfer.id}
            data-iori-put={transfer.kind === "put" ? name : undefined}
            data-iori-save={transfer.kind === "save" ? name : undefined}
            role={saved ? "status" : undefined}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-xs">
              {archive ? (
                <span title={archive.path || root}>
                  <MiddleEllipsis
                    text={name}
                    className="block overflow-hidden whitespace-nowrap text-foreground"
                  />
                  {parent && (
                    <MiddleEllipsis
                      text={parent}
                      className="block overflow-hidden whitespace-nowrap text-muted-foreground"
                    />
                  )}
                </span>
              ) : (
                <span
                  className="truncate text-foreground tabular-nums"
                  title={transfer.path}
                >
                  {name}
                </span>
              )}
              <span className="flex flex-wrap gap-x-1 text-muted-foreground tabular-nums">
                {status.map((part, index) => (
                  <span key={`${index}-${part}`} className="whitespace-nowrap">
                    {index > 0 ? `· ${part}` : part}
                  </span>
                ))}
              </span>
              {!saved && !saving && (
                <progress
                  className="h-1 w-full [border:revert] accent-primary"
                  value={size === undefined ? undefined : transfer.written}
                  max={size || 1}
                  aria-label={name}
                />
              )}
            </div>
            {!saving && (
              <Button
                variant={saved ? "ghost" : "outline"}
                size="sm"
                className="[@media(pointer:coarse)]:min-h-11"
                data-iori-action={
                  transfer.kind === "put"
                    ? "files-put-cancel"
                    : archive
                      ? undefined
                      : "files-save-cancel"
                }
                onClick={() => fileTransfers.cancel(transfer)}
              >
                {saved ? t("Close") : t("Cancel")}
              </Button>
            )}
          </div>
        );
      })}
    </>
  );
  return {
    put,
    folderActions,
    save,
    controls,
    folderError: () =>
      fileTransfers.fail({
        host,
        root,
        path: "",
        folder: "",
        kind: "put",
        retryable: false,
        message: t(
          "Nothing was uploaded because the selection included a folder. Select files only.",
        ),
      }),
  };
}
