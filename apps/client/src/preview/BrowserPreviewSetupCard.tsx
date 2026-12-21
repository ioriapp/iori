import { useState } from "react";
import { Globe, Link2, Server } from "lucide-react";
import type {
  BrowserPreviewStatus,
  DetectedSystemBrowser,
} from "@iori/protocol";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Progress } from "../components/ui/progress.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import { LoadRecovery } from "../components/page-layout.tsx";
import { AsyncState } from "../components/AsyncState.tsx";
import { native } from "../native.ts";
import {
  previewCapacity,
  previewErrorMessage,
  compactPreviewAddress,
} from "./browser-preview-helpers.ts";
import type { BrowserPreviewStrings } from "./types.ts";
import type { BrowserPreviewController } from "./use-browser-preview-status.ts";

type Props = {
  strings: BrowserPreviewStrings;
  preview: BrowserPreviewController;
};

export function StatusFeedback({ strings: s, preview }: Props) {
  if (!preview.connected)
    return (
      <div role="status" className="text-xs text-muted-foreground">
        {s.disconnected}
      </div>
    );
  if (preview.error !== undefined)
    return (
      <LoadRecovery
        message={previewErrorMessage(s, preview.error)}
        retryLabel={s.retry}
        onRetry={preview.refresh}
      />
    );
  if (preview.loading)
    return (
      <AsyncState compact mode="loading" emptyTitle="" errorTitle={s.failed}>
        {null}
      </AsyncState>
    );
  return null;
}

export function browserChoice(
  status: BrowserPreviewStatus,
  s: BrowserPreviewStrings,
  browser?: DetectedSystemBrowser,
) {
  const download =
    status.managedDownloadBytes !== undefined
      ? previewCapacity(status.managedDownloadBytes)
      : undefined;
  const extracted =
    status.managedExtractedBytes !== undefined
      ? previewCapacity(status.managedExtractedBytes)
      : undefined;
  return {
    name: browser?.name ?? "Chrome for Testing",
    description: browser
      ? s.system
      : download
        ? s.capacity(download, extracted)
        : undefined,
    download: s.download(download),
  };
}

export function InstallProgress({
  strings: s,
  preview,
  settings,
}: Props & { settings?: boolean }) {
  const status = preview.status!;
  const progress = status.installProgress;
  const stage = progress?.stage ?? "downloading";
  const total = progress?.totalBytes ?? status.managedDownloadBytes;
  const done = progress?.downloadedBytes;
  return (
    <div className="flex w-full flex-col gap-3">
      <div className="flex flex-wrap justify-between gap-1">
        <strong>{status.browserName ?? "Chrome for Testing"}</strong>
        {done !== undefined && (
          <span className="font-mono text-xs">
            {previewCapacity(done)}
            {total ? " / " + previewCapacity(total) : ""}
          </span>
        )}
      </div>
      {stage === "downloading" && total && done !== undefined ? (
        <Progress aria-label={s[stage]} value={(100 * done) / total} />
      ) : null}
      <span role="status" className="flex items-center gap-2">
        <Spinner />
        {s[stage]}
      </span>
      <p className="text-xs text-muted-foreground">
        {settings ? s.continued : s.background}
      </p>
      <Button
        className="self-start"
        variant="outline"
        pending={preview.pending === "browserPreview.cancelInstall"}
        disabled={
          !preview.connected || !progress?.canCancel || stage === "canceling"
        }
        onClick={preview.cancelInstall}
      >
        {s.cancel}
      </Button>
    </div>
  );
}

export function LaunchError({ strings: s, preview }: Props) {
  const status = preview.status!;
  const diagnostics = status.diagnostics;
  const command = diagnostics?.suggestedCommand;
  const [copied, setCopied] = useState<string>();
  const reinstall =
    diagnostics &&
    ["download_failed", "disk_full", "verification_failed"].includes(
      diagnostics.kind,
    );
  return (
    <div className="flex min-w-0 flex-col gap-2 [overflow-wrap:anywhere]">
      <div role="alert" className="text-status-failed-text">
        {previewErrorMessage(s, diagnostics?.kind ?? "launch_failed")}
      </div>
      {diagnostics?.kind === "sandbox_unavailable" && <p>{s.sandbox}</p>}
      {diagnostics?.missingLibraries?.length ? (
        <code>{diagnostics.missingLibraries.join(", ")}</code>
      ) : null}
      {command && (
        <div className="flex items-center gap-2">
          <Input
            className="font-mono"
            value={command}
            readOnly
            aria-label={s.missingLibraries}
            onFocus={(e) => e.currentTarget.select()}
          />
          <Button
            variant="outline"
            disabled={!preview.connected}
            onClick={() =>
              void native.clipboardWrite(command).then(
                () => setCopied(command),
                () => setCopied(undefined),
              )
            }
          >
            {copied === command ? s.copied : s.copy}
          </Button>
        </div>
      )}
      <Button
        className="self-start"
        pending={
          preview.pending === "browserPreview.recheck" ||
          preview.pending === "browserPreview.install"
        }
        disabled={!preview.connected || !!preview.pending}
        onClick={() =>
          reinstall ? preview.install("managed") : preview.recheck()
        }
      >
        {s.retry}
      </Button>
    </div>
  );
}

export function BrowserPreviewSetupCard({
  hostName,
  url,
  onOpenSettings,
  strings: s,
  preview,
}: Props & {
  hostName: string;
  url?: string;
  onOpenSettings: () => void;
}) {
  const { status, connected, pending } = preview;
  const browser = status?.detectedBrowsers[0];
  const choice = status && browserChoice(status, s, browser);
  return (
    <div className="flex h-full min-w-0 overflow-auto p-4">
      <div className="m-auto flex w-full max-w-sm flex-col gap-4 text-sm [overflow-wrap:anywhere]">
        <Globe className="size-8 text-muted-foreground" aria-hidden />
        <h2 className="text-lg font-semibold">{s.title}</h2>
        <div className="flex flex-col gap-1 text-xs">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Server className="size-4 shrink-0" />
            {hostName}
          </div>
          {url && (
            <div className="flex items-center gap-2">
              <Link2 className="size-4 shrink-0" />
              <code>{compactPreviewAddress(url)}</code>
            </div>
          )}
        </div>
        <StatusFeedback strings={s} preview={preview} />
        {status?.state === "installing" ? (
          <InstallProgress strings={s} preview={preview} />
        ) : (
          <>
            {status?.state === "error" && (
              <>
                <LaunchError strings={s} preview={preview} />
                {status.diagnostics?.canAllowNoSandbox && (
                  <p>{s.sandboxSettings}</p>
                )}
              </>
            )}
            {status?.state === "not_installed" && choice && (
              <div className="border-y py-3">
                <strong>{choice.name}</strong>
                <p className="text-xs text-muted-foreground">
                  {choice.description}
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {status?.state === "not_installed" && (
                <Button
                  disabled={!connected || !!pending}
                  pending={pending === "browserPreview.install"}
                  onClick={() =>
                    browser
                      ? preview.install("system", browser.path)
                      : preview.install("managed")
                  }
                >
                  {browser ? s.enableOpen : s.installOpen}
                </Button>
              )}
              {status && (
                <Button variant="ghost" onClick={onOpenSettings}>
                  {s.settings}
                </Button>
              )}
            </div>
            {status?.state === "not_installed" && browser && (
              <Button
                className="h-auto self-start text-wrap text-muted-foreground"
                variant="ghost"
                disabled={!connected || !!pending}
                onClick={() => preview.install("managed")}
              >
                {choice?.download}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
