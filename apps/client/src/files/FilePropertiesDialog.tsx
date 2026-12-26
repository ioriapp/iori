import { useEffect, useState, type ReactNode } from "react";
import type { FileProperties } from "@iori/protocol";
import { Check, Copy, FileCode, Folder, Link, RotateCw } from "lucide-react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { translator } from "../i18n.ts";
import { copyErrorKey } from "../reading/clipboard.ts";
import { native } from "../native.ts";
import { formatBytes, formatDetailedDate } from "../reading/format.ts";
import type { ImageSize } from "../reading/ImageViewport.tsx";
import { ReadingError } from "../reading/ReadingError.tsx";
import { ReadingLoading } from "../reading/ReadingStates.tsx";
import { readErrorCopy, type ReadingTransport } from "../reading/transport.ts";

function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(5rem,1fr)_minmax(0,2fr)] items-baseline gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function CopyPath({ value, locale }: { value: string; locale: string }) {
  const t = translator(locale);
  const [copyError, setCopyError] = useState<string>();
  const [state, setState] = useState<"Copy" | "Copied" | "Retry">("Copy");
  const Icon = state === "Copied" ? Check : state === "Retry" ? RotateCw : Copy;
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-1">
      <code className="min-w-0 flex-1 self-center font-mono text-xs break-all">
        {value}
      </code>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="shrink-0 [@media(pointer:coarse)]:size-10"
        title={t(state)}
        aria-label={t(state)}
        onClick={() =>
          void native.clipboardWrite(value).then(
            () => {
              setState("Copied");
              setCopyError(undefined);
            },
            async (cause: unknown) => {
              setState("Retry");
              setCopyError(await copyErrorKey(cause));
            },
          )
        }
      >
        <Icon />
      </Button>
      {copyError && (
        <span
          className="basis-full text-xs text-status-failed-text"
          role="alert"
        >
          {t(copyError)}
        </span>
      )}
    </div>
  );
}

function Properties({
  value,
  dimensions,
  standalone,
  locale,
}: {
  value: FileProperties;
  dimensions?: ImageSize;
  standalone: boolean;
  locale: string;
}) {
  const t = translator(locale);
  const {
    kind,
    fileKind,
    text,
    symlink,
    permissions,
    directChildren,
    sizeBytes,
  } = value;
  const Icon =
    kind === "symlink" ? Link : kind === "directory" ? Folder : FileCode;
  const fileTypes = {
    text: "Text",
    markdown: "Text",
    image: "Image",
    binary: "Binary",
    unsupported: "Unsupported format",
  };
  const type =
    kind === "symlink"
      ? "Symbolic link"
      : kind === "directory"
        ? "Folder"
        : fileTypes[fileKind ?? "unsupported"];
  const status =
    symlink?.status === "broken"
      ? "Broken link"
      : symlink?.status === "outside_root"
        ? "Outside open folder"
        : undefined;
  const size =
    sizeBytes !== undefined &&
    (sizeBytes >= 1024
      ? t("{formatted} ({bytes} bytes)").replace(
          "{formatted}",
          formatBytes(sizeBytes, locale),
        )
      : t(sizeBytes === 1 ? "{bytes} byte" : "{bytes} bytes")
    ).replace("{bytes}", sizeBytes.toLocaleString(locale));
  return (
    <>
      <div className="flex min-w-0 items-start gap-2.5 border-b border-border-subtle pb-3">
        <Icon
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 text-muted-foreground"
        />
        <dl className="min-w-0">
          <dt className="sr-only">{t("Name")}</dt>
          <dd className="font-medium break-all">{value.name}</dd>
          <dt className="sr-only">{t("Type")}</dt>
          <dd className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {t(type)}
            {status && <Badge variant="waiting">{t(status)}</Badge>}
          </dd>
        </dl>
      </div>
      <dl className="grid min-w-0 gap-2 text-sm">
        {size && <Property label={t("Size")}>{size}</Property>}
        {directChildren && (
          <Property label={t("Items")}>
            {t("{total} ({directories}, {files})")
              .replace(
                "{total}",
                t(
                  directChildren.total === 1 ? "{total} item" : "{total} items",
                ).replace(
                  "{total}",
                  directChildren.total.toLocaleString(locale),
                ),
              )
              .replace(
                "{directories}",
                t(
                  directChildren.directories === 1
                    ? "{directories} folder"
                    : "{directories} folders",
                ).replace(
                  "{directories}",
                  directChildren.directories.toLocaleString(locale),
                ),
              )
              .replace(
                "{files}",
                t(
                  directChildren.files === 1 ? "{files} file" : "{files} files",
                ).replace(
                  "{files}",
                  directChildren.files.toLocaleString(locale),
                ),
              )}
          </Property>
        )}
        {fileKind === "image" && dimensions && (
          <Property label={t("Dimensions")}>
            {dimensions.width} × {dimensions.height} px
          </Property>
        )}
        {value.mimeType && (
          <Property label={t("MIME type")}>{value.mimeType}</Property>
        )}
        {text?.lineCount !== undefined && (
          <Property label={t("Lines")}>
            {t(text.lineCount === 1 ? "{count} line" : "{count} lines").replace(
              "{count}",
              text.lineCount.toLocaleString(locale),
            )}
          </Property>
        )}
        {text?.encoding && (
          <Property label={t("Encoding")}>{text.encoding}</Property>
        )}
        {text?.eol && (
          <Property label={t("files.End of line")}>{t(text.eol)}</Property>
        )}
        {text?.language && (
          <Property label={t("Language")}>{text.language}</Property>
        )}
        {symlink && (
          <Property label={t("Link target")}>
            <CopyPath value={symlink.target} locale={locale} />
          </Property>
        )}
        {value.modifiedAtMs !== undefined && (
          <Property label={t("Date modified")}>
            {formatDetailedDate(value.modifiedAtMs, locale)}
          </Property>
        )}
        {value.createdAtMs !== undefined && (
          <Property label={t("Date created")}>
            {formatDetailedDate(value.createdAtMs, locale)}
          </Property>
        )}
        {(permissions?.mode ||
          permissions?.readonly ||
          permissions?.executable) && (
          <Property label={t("files.Permissions")}>
            <div className="flex flex-wrap items-center gap-1.5">
              {permissions.mode && (
                <code className="font-mono text-xs">
                  {permissions.mode}
                  {permissions.octal && ` (${permissions.octal})`}
                </code>
              )}
              {permissions.executable && (
                <Badge variant="secondary">{t("Executable")}</Badge>
              )}
              {permissions.readonly && (
                <Badge variant="secondary">{t("files.Read-only")}</Badge>
              )}
            </div>
          </Property>
        )}
      </dl>
      <section className="grid min-w-0 gap-2 border-t border-border-subtle pt-3">
        <h3 className="text-sm font-medium">{t("Location")}</h3>
        <dl className="grid min-w-0 gap-2">
          {value.path && !standalone && (
            <Property label={t("Relative path")}>
              <CopyPath value={value.path} locale={locale} />
            </Property>
          )}
          <Property label={t("Path")}>
            <CopyPath value={value.absolutePath} locale={locale} />
          </Property>
        </dl>
      </section>
    </>
  );
}

export function FilePropertiesDialog({
  transport,
  root,
  path,
  standalone,
  locale,
  dimensions,
  returnFocus,
  onClose,
}: {
  transport: ReadingTransport;
  root: string;
  path: string;
  standalone: boolean;
  locale: string;
  dimensions?: ImageSize;
  returnFocus: HTMLElement;
  onClose: () => void;
}) {
  const t = translator(locale);
  const [value, setValue] = useState<FileProperties>();
  const [failure, setFailure] = useState<{ reason?: string }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailure(undefined);
    void transport
      .request("files.properties", { root, path }, controller.signal)
      .then(
        (result) => {
          if (!controller.signal.aborted) setValue(result);
        },
        (error: unknown) => {
          if (!controller.signal.aborted)
            setFailure({ reason: readErrorCopy(error, locale) });
        },
      );
    return () => controller.abort();
  }, [transport, root, path, attempt, locale]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-iori-dialog="file-properties"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus.focus({ preventScroll: true });
        }}
        showCloseButton={false}
        className="dialog-top [--dialog-min-height:30rem] overflow-hidden sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>{t("Properties")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="min-w-0">
          {failure ? (
            <ReadingError
              retryLabel={t("Retry")}
              onRetry={() => setAttempt((n) => n + 1)}
            >
              {t("Could not load properties.")} {failure.reason}
            </ReadingError>
          ) : value ? (
            <Properties
              value={value}
              dimensions={dimensions}
              standalone={standalone}
              locale={locale}
            />
          ) : (
            <ReadingLoading label={t("Loading")} compact rows={3} />
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            variant="outline"
            className="max-md:min-h-11"
            onClick={onClose}
          >
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
