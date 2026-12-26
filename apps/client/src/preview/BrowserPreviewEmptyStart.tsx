import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import {
  normalizeBrowserPreviewUrl,
  type ResultByMethod,
} from "@iori/protocol";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { LoadRecovery } from "../components/page-layout.tsx";
import { ErrorMessage } from "../settings/shared.tsx";
import { StatusFeedback } from "./BrowserPreviewSetupCard.tsx";
import type { BrowserPreviewStrings } from "./types.ts";
import type { BrowserPreviewController } from "./use-browser-preview-status.ts";

export function BrowserPreviewEmptyStart({
  preview,
  worktreePath,
  mobile,
  strings: s,
  onOpen,
  initialAddress = "",
}: {
  preview: BrowserPreviewController;
  worktreePath: string;
  mobile: boolean;
  strings: BrowserPreviewStrings;
  onOpen: (url: string) => void;
  initialAddress?: string;
}) {
  const [value, setValue] = useState(initialAddress);
  const [ports, setPorts] =
    useState<ResultByMethod["browserPreview.probePorts"]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { probePorts, connected } = preview;
  useEffect(() => {
    if (!connected) return;
    let current = true;
    setFailed(false);
    void probePorts(worktreePath).then((result) => {
      if (!current) return;
      if (result) setPorts(result);
      else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [probePorts, connected, worktreePath, attempt]);
  const address = normalizeBrowserPreviewUrl(value);
  const invalid = !!value && !address.ok;
  return (
    <div className="h-full min-w-0 overflow-auto p-4">
      <div className="mx-auto flex w-full max-w-sm flex-col gap-3 pt-6 text-sm sm:pt-10">
        <h2 className="font-semibold">{s.title}</h2>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (address.ok && connected) onOpen(address.url);
          }}
        >
          <Input
            autoFocus={!mobile}
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={invalid}
            aria-label={s.address}
            placeholder={s.address}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="pointer-coarse:min-h-[40px]"
          />
          <Button type="submit" disabled={!address.ok || !connected}>
            {s.open}
          </Button>
        </form>
        <ErrorMessage message={invalid ? s.invalid : undefined} />
        <StatusFeedback strings={s} preview={preview} />
        {failed && connected && (
          <LoadRecovery
            message={s.failed}
            retryLabel={s.retry}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        )}
        {ports && ports.listeningPorts.length > 0 && (
          <>
            <h3 className="font-medium">{s.listening}</h3>
            {ports.listeningPorts.map((port) => (
              <Button
                key={port}
                variant="outline"
                disabled={!connected}
                onClick={() => onOpen("http://localhost:" + port + "/")}
              >
                <span className="size-2 rounded-full bg-status-running" />
                localhost:{port}
                <ChevronRight className="ml-auto" />
              </Button>
            ))}
          </>
        )}
        {ports?.assignedRange && (
          <code className="text-xs text-muted-foreground">
            IORI_PORT{" "}
            {[ports.assignedRange.start, ports.assignedRange.end].join("–")}
          </code>
        )}
      </div>
    </div>
  );
}
