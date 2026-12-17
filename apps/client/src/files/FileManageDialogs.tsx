import { useEffect, useId, useRef, useState } from "react";
import { ChevronRight, CornerLeftUp, Folder } from "lucide-react";
import type { FileEntry } from "@iori/protocol";
import { translator } from "../i18n.ts";
import {
  ReadError,
  readErrorCopy,
  type ReadingTransport,
} from "../reading/transport.ts";
import { joinHostPath } from "../reading/local-file-manager.ts";
import { NameEllipsis } from "../reading/PathEllipsis.tsx";
import { ReadingError } from "../reading/ReadingError.tsx";
import { ReadingEmpty, ReadingLoading } from "../reading/ReadingStates.tsx";
import { usePagedList } from "../reading/paged.ts";
import { VirtualRows } from "../reading/VirtualRows.tsx";
import { LIST_ROW_PROBE_CLASS, useRowHeight } from "../reading/rowHeight.ts";
import { canMoveToFolder, isDirectory } from "./file-entry.ts";
import { parentOf } from "./tree-anchor.ts";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { Label } from "../components/ui/label";
import { Input } from "../components/ui/input";

export function fileManageErrorCopy(error: unknown, locale: string): string {
  const t = translator(locale);
  if (!(error instanceof ReadError)) {
    return t("Could not complete this operation.");
  }
  const copy: Record<string, string> = {
    put_exists: "An item with this name already exists.",
    not_registered: "not_registered",
    path_outside_root: "This path is outside the open folder.",
    path_not_found: "The file or folder was not found.",
    not_a_directory: "This path is not a folder.",
    permission_denied: "You do not have permission to complete this operation.",
    invalid_request: "Enter a valid name.",
  };
  return t(copy[error.code] ?? "Could not complete this operation.");
}

export type FileCreateDialogProps = {
  open: boolean;
  kind: "file" | "directory";
  parentFolder: string;
  locale: string;
  onOpenChange: (open: boolean) => void;
  onSubmit: (relativePath: string) => Promise<string | undefined>;
};

export function FileCreateDialog({
  open,
  kind,
  parentFolder,
  locale,
  onOpenChange,
  onSubmit,
}: FileCreateDialogProps) {
  const t = translator(locale);
  const nameId = useId();
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (open) {
      setName("");
      setError(undefined);
      setPending(false);
    }
  }, [open, kind, parentFolder]);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed || pending) return;
    const relativePath = parentFolder ? `${parentFolder}/${trimmed}` : trimmed;
    setPending(true);
    setError(undefined);
    try {
      const message = await onSubmit(relativePath);
      if (message) setError(message);
      else onOpenChange(false);
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onOpenChange(false);
      }}
    >
      <DialogContent
        data-iori-dialog="file-create"
        className="max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 max-md:p-4 sm:max-w-md mobile:[&_[data-slot=dialog-close]]:size-11 [@media(pointer:coarse)]:[&_[data-slot=dialog-close]]:size-11"
      >
        <DialogHeader>
          <DialogTitle>
            {t(kind === "file" ? "New file" : "New folder")}
          </DialogTitle>
          {parentFolder && (
            <DialogDescription className="truncate font-mono text-xs">
              {parentFolder}
            </DialogDescription>
          )}
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={nameId}>
              {t(kind === "file" ? "File name" : "Folder name")}
            </Label>
            <Input
              id={nameId}
              autoFocus
              value={name}
              disabled={pending}
              data-iori-field="file-create-name"
              aria-invalid={Boolean(error)}
              className="[@media(pointer:coarse)]:h-11"
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError(undefined);
              }}
            />
            {error && (
              <p className="text-xs text-status-failed-text" role="alert">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              className="max-md:min-h-11 max-md:w-full max-md:text-sm"
              onClick={() => onOpenChange(false)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="submit"
              pending={pending}
              disabled={!name.trim()}
              data-iori-action="file-create-confirm"
              className="max-md:min-h-11 max-md:w-full max-md:text-sm"
            >
              {t("Create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export type FileRenameDialogProps = {
  target?: { path: string; name: string; isDirectory: boolean };
  locale: string;
  onOpenChange: (open: boolean) => void;
  onSubmit: (from: string, to: string) => Promise<string | undefined>;
};

export function FileRenameDialog({
  target,
  locale,
  onOpenChange,
  onSubmit,
}: FileRenameDialogProps) {
  const t = translator(locale);
  const nameId = useId();
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (target) {
      setName(target.name);
      setError(undefined);
      setPending(false);
    }
  }, [target]);

  const submit = async () => {
    if (!target || pending) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    if (trimmed === target.name) {
      onOpenChange(false);
      return;
    }
    const slash = target.path.lastIndexOf("/");
    const parent = slash < 0 ? "" : target.path.slice(0, slash);
    const to = parent ? `${parent}/${trimmed}` : trimmed;
    setPending(true);
    setError(undefined);
    try {
      const message = await onSubmit(target.path, to);
      if (message) setError(message);
      else onOpenChange(false);
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(next) => {
        if (!next && !pending) onOpenChange(false);
      }}
    >
      <DialogContent
        data-iori-dialog="file-rename"
        className="max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 max-md:p-4 sm:max-w-md mobile:[&_[data-slot=dialog-close]]:size-11 [@media(pointer:coarse)]:[&_[data-slot=dialog-close]]:size-11"
        onOpenAutoFocus={(event) => {
          const input = inputRef.current;
          if (!input || !target) return;
          event.preventDefault();
          input.focus({ preventScroll: true });
          const dot = target.isDirectory ? -1 : target.name.lastIndexOf(".");
          if (dot > 0) input.setSelectionRange(0, dot);
          else input.select();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("files.Rename")}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={nameId}>{t("New name")}</Label>
            <Input
              id={nameId}
              ref={inputRef}
              value={name}
              disabled={pending}
              data-iori-field="file-rename-name"
              aria-invalid={Boolean(error)}
              className="[@media(pointer:coarse)]:h-11"
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError(undefined);
              }}
            />
            {error && (
              <p className="text-xs text-status-failed-text" role="alert">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              className="max-md:min-h-11 max-md:w-full max-md:text-sm"
              onClick={() => onOpenChange(false)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="submit"
              pending={pending}
              disabled={!name.trim()}
              data-iori-action="file-rename-confirm"
              className="max-md:min-h-11 max-md:w-full max-md:text-sm"
            >
              {t("files.Rename")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FileMoveDialog({
  target,
  root,
  transport,
  connected,
  locale,
  onClose,
  onSubmit,
}: {
  target: FileEntry;
  root: string;
  transport: ReadingTransport;
  connected: boolean;
  locale: string;
  onClose: () => void;
  onSubmit: (from: string, folder: string) => Promise<string | undefined>;
}) {
  const t = translator(locale);
  const [folder, setFolder] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [collision, setCollision] = useState(false);
  const row = useRowHeight();
  const folders = usePagedList<FileEntry>(
    JSON.stringify([folder, connected]),
    async (start, count, signal) => {
      const result = await transport.request(
        "files.list",
        {
          root,
          path: folder,
          start,
          count,
          locate: target.name,
        },
        signal,
      );
      if (!signal.aborted) setCollision(result.located !== undefined);
      // files.list orders directories before files, even across pages.
      const items = result.entries.filter(isDirectory);
      return {
        items,
        hasMore:
          items.length === result.entries.length &&
          start + items.length < result.total,
      };
    },
  );
  useEffect(() => {
    if (connected) folders.ensure(0, 0);
  }, [connected, folders]);

  const browse = (path: string) => {
    setError(undefined);
    setCollision(false);
    setFolder(path);
  };
  const allowed = canMoveToFolder(target.path, folder);
  const conflict = allowed && collision;
  const canSubmit =
    connected && folders.loaded && !folders.error && allowed && !conflict;
  const move = async () => {
    if (pending || !canSubmit) return;
    setPending(true);
    setError(undefined);
    try {
      const message = await onSubmit(target.path, folder);
      if (message) setError(message);
      else onClose();
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="gap-2 max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 max-md:p-4 sm:max-w-md"
      >
        <DialogHeader className="pr-0">
          <DialogTitle>{t("Move")}</DialogTitle>
          <DialogDescription className="max-h-[15dvh] overflow-y-auto text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
            {target.path}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 items-center gap-2 border-b border-border pb-1">
          <Button
            size="icon-sm"
            variant="ghost"
            className="mobile:size-11 [@media(pointer:coarse)]:size-11"
            disabled={!folder || pending}
            aria-label={t("Back")}
            onClick={() => browse(parentOf(folder))}
          >
            <CornerLeftUp />
          </Button>
          <span className="max-h-[15dvh] overflow-y-auto text-xs font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">
            {folder ? joinHostPath(root, folder) : root}
          </span>
        </div>
        <DialogBody className="mx-0 flex h-64 min-h-10 flex-col gap-1 px-0">
          <div
            ref={row.probe}
            className={`${LIST_ROW_PROBE_CLASS} mobile:h-10`}
            aria-hidden="true"
          />
          {!connected ? (
            <ReadingEmpty compact title={t("Disconnected")} />
          ) : folders.error ? (
            <ReadingError
              retryLabel={t("Retry")}
              onRetry={() => folders.retry()}
            >
              {readErrorCopy(folders.error, locale) ??
                t("Could not read this.")}
            </ReadingError>
          ) : !folders.loaded ? (
            <ReadingLoading compact label={t("Loading")} />
          ) : folders.count === 0 ? (
            <ReadingEmpty compact title={t("No items to display")} />
          ) : (
            <VirtualRows
              key={folder}
              count={folders.count}
              rowHeight={row.height}
              label={t("Choose folder")}
              className="overflow-x-hidden [&_.reading-virtual-row]:w-full"
              onRange={(first, last) => folders.ensure(first, last)}
              renderRow={(index) => {
                const item = folders.get(index);
                if (!item) return null;
                return (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-full w-full justify-start"
                    disabled={pending || item.path === target.path}
                    title={item.name}
                    aria-label={item.name}
                    onClick={() => browse(item.path)}
                  >
                    <Folder />
                    <NameEllipsis text={item.name} />
                    <ChevronRight className="ml-auto text-muted-foreground" />
                  </Button>
                );
              }}
            />
          )}
        </DialogBody>
        {connected && (error || conflict) && (
          <p className="text-xs text-status-failed-text" role="alert">
            {error ?? t("An item with this name already exists.")}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button
            pending={pending}
            disabled={!canSubmit}
            onClick={() => void move()}
          >
            {t("Move here")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type FileDeleteDialogProps = {
  target?: {
    path: string;
    name: string;
    isDirectory: boolean;
    isSymlink: boolean;
  };
  locale: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: (path: string) => Promise<string | undefined>;
};

export function FileDeleteDialog({
  target,
  locale,
  onOpenChange,
  onConfirm,
}: FileDeleteDialogProps) {
  const t = translator(locale);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (target) {
      setError(undefined);
      setPending(false);
    }
  }, [target]);

  const confirm = async () => {
    if (!target || pending) return;
    setPending(true);
    setError(undefined);
    try {
      const message = await onConfirm(target.path);
      if (message) setError(message);
      else onOpenChange(false);
    } finally {
      setPending(false);
    }
  };

  const description = target
    ? target.isSymlink
      ? t("This deletes only this link. Its target is unaffected.")
      : target.isDirectory
        ? t(
            "This permanently deletes the folder and everything inside it, and cannot be undone.",
          )
        : t("This permanently deletes the file and cannot be undone.")
    : "";

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(next) => {
        if (!next && !pending) onOpenChange(false);
      }}
    >
      <DialogContent
        data-iori-dialog="file-delete"
        showCloseButton={false}
        className="max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 max-md:p-4 sm:max-w-md"
      >
        <DialogHeader className="pr-0">
          <DialogTitle>
            {target
              ? t("Delete {name}?").replace("{name}", () => target.name)
              : ""}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error && (
          <p className="text-xs text-status-failed-text" role="alert">
            {error}
          </p>
        )}
        <DialogFooter className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            autoFocus
            disabled={pending}
            className="max-md:min-h-11 max-md:w-full max-md:text-sm"
            onClick={() => onOpenChange(false)}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            pending={pending}
            data-iori-action="file-delete-confirm"
            className="max-md:min-h-11 max-md:w-full max-md:text-sm"
            onClick={() => void confirm()}
          >
            {t("Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
