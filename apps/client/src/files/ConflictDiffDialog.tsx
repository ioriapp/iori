import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Change } from "diff";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import { translator } from "../i18n.ts";
import { ReadingError } from "../reading/ReadingError.tsx";
import { ReadingLoading } from "../reading/ReadingStates.tsx";
import { readErrorCopy } from "../reading/transport.ts";

export function ConflictDiffDialog({
  path,
  locale,
  localText,
  read,
  onClose,
}: {
  path: string;
  locale: string;
  localText: string;
  read: (signal: AbortSignal) => Promise<string>;
  onClose: () => void;
}) {
  const t = translator(locale);
  const [attempt, retry] = useState(0);
  const [changes, setChanges] = useState<Change[]>();
  const [error, setError] = useState<string>();
  const readExternal = useEffectEvent(read);
  useEffect(() => {
    const controller = new AbortController();
    let worker: Worker | undefined;
    const failed = (cause: unknown) => {
      if (!controller.signal.aborted)
        setError(
          readErrorCopy(cause, locale) ??
            translator(locale)("Could not read this."),
        );
    };
    void readExternal(controller.signal)
      .then((external) => {
        if (controller.signal.aborted) return;
        worker = new Worker(
          new URL("./conflict-diff.worker.ts", import.meta.url),
          { type: "module" },
        );
        worker.onmessage = ({ data }: MessageEvent<Change[]>) => {
          setChanges(data);
          worker?.terminate();
        };
        worker.onerror = failed;
        worker.postMessage({ external, local: localText });
      })
      .catch(failed);
    return () => {
      controller.abort();
      worker?.terminate();
    };
  }, [attempt, localText, locale]);
  const firstLine = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    firstLine.current?.scrollIntoView({ block: "nearest" });
  }, [changes]);
  const firstChange = changes?.findIndex(
    (change) => change.added || change.removed,
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent frame="work-tall" className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("Show diff")}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {path}
          </DialogDescription>
          <div className="flex flex-wrap gap-3 text-xs">
            <span className="text-diff-del-text">− {t("Host")}</span>
            <span className="text-diff-add-text">+ {t("Unsaved changes")}</span>
          </div>
        </DialogHeader>
        <DialogBody className="block">
          {error ? (
            <ReadingError
              retryLabel={t("Retry")}
              onRetry={() => {
                setError(undefined);
                retry((n) => n + 1);
              }}
            >
              {error}
            </ReadingError>
          ) : !changes ? (
            <ReadingLoading label={t("Loading")} />
          ) : (
            <pre className="select-text font-mono text-xs whitespace-pre-wrap wrap-anywhere">
              {changes.map(({ added, removed, value }, index) => (
                <span
                  key={index}
                  ref={index === firstChange ? firstLine : undefined}
                  className={
                    added
                      ? "block bg-diff-add-bg text-diff-add-text"
                      : removed
                        ? "block bg-diff-del-bg text-diff-del-text"
                        : "block text-muted-foreground"
                  }
                >
                  {value.replace(
                    /^(?=.|\n)/gm,
                    added ? "+ " : removed ? "− " : "  ",
                  )}
                </span>
              ))}
            </pre>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
