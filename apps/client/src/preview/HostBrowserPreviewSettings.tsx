import { useState } from "react";
import { useUiTranslation } from "../components/use-ui-translation.ts";
import { PreviewStopButton } from "./BrowserPreviewShareBar.tsx";
import {
  FieldRow,
  PageBody,
  useSettingsSnapshot,
  SettingsSection,
} from "../components/page-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import { Badge } from "../components/ui/badge.tsx";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { SwitchRow } from "../settings/shared.tsx";
import {
  browserChoice,
  InstallProgress,
  LaunchError,
  StatusFeedback,
} from "./BrowserPreviewSetupCard.tsx";
import {
  compactPreviewAddress,
  previewCapacity,
  previewPermissions,
} from "./browser-preview-helpers.ts";
import {
  useBrowserPreviewStatus,
  type BrowserPreviewController,
} from "./use-browser-preview-status.ts";
import type { BrowserPreviewStrings } from "./types.ts";

export type HostBrowserPreviewSettingsProps = {
  hostKey: string | undefined;
  hostName: string;
  hostConnected: boolean;
  strings: BrowserPreviewStrings;
};

export function HostBrowserPreviewSettings({
  hostKey,
  hostConnected,
  strings,
}: HostBrowserPreviewSettingsProps) {
  const live = useBrowserPreviewStatus(hostKey, hostConnected);
  const status = useSettingsSnapshot(
    "browserPreview.status",
    hostKey,
    live.status,
  );
  const preview = { ...live, status, loading: live.loading && !status };
  return (
    <PageBody>
      <SettingsSection>
        <StatusFeedback preview={preview} strings={strings} />
        {preview.status && (
          <SettingsBody
            key={hostKey + ":" + preview.status.state}
            preview={preview}
            strings={strings}
          />
        )}
      </SettingsSection>
    </PageBody>
  );
}

function SettingsBody({
  preview,
  strings: s,
}: {
  preview: BrowserPreviewController;
  strings: BrowserPreviewStrings;
}) {
  const { connected, pending } = preview;
  const t = useUiTranslation();
  const status = preview.status!;
  const [source, setSource] = useState<string>();
  const [confirm, setConfirm] = useState<"clear" | "uninstall">();
  const [cleared, setCleared] = useState(false);
  const disabled = !connected || !!pending;
  if (status.state === "installing")
    return <InstallProgress settings strings={s} preview={preview} />;
  if (status.state === "not_installed") {
    const browser =
      source === undefined
        ? status.detectedBrowsers[0]
        : status.detectedBrowsers.find((b) => "system:" + b.id === source);
    const choice = browserChoice(status, s, browser);
    return (
      <>
        <FieldRow label={s.status}>{s.notInstalled}</FieldRow>
        {status.detectedBrowsers.length > 0 && (
          <FieldRow label={s.browser}>
            <Select
              disabled={disabled}
              value={browser ? "system:" + browser.id : "managed"}
              onValueChange={setSource}
            >
              <SelectTrigger aria-label={s.browser} className="max-w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {status.detectedBrowsers.map((b) => (
                  <SelectItem key={b.id} value={"system:" + b.id}>
                    {b.name} {b.version}
                  </SelectItem>
                ))}
                <SelectItem value="managed">Chrome for Testing</SelectItem>
              </SelectContent>
            </Select>
          </FieldRow>
        )}
        <FieldRow label={choice.name} description={choice.description}>
          <Button
            pending={pending === "browserPreview.install"}
            disabled={disabled}
            onClick={() =>
              browser
                ? preview.install("system", browser.path)
                : preview.install("managed")
            }
          >
            {browser ? s.enable : s.install}
          </Button>
        </FieldRow>
      </>
    );
  }
  const system = status.source === "system";
  const sessions = status.activeSessions;
  const clearing = confirm === "clear";
  async function clearData() {
    setCleared(await preview.clearData());
  }
  const sandbox =
    status.platform.startsWith("linux") &&
    (status.diagnostics?.canAllowNoSandbox || status.allowNoSandbox);
  return (
    <>
      {sandbox && (
        <SwitchRow label={s.allowNoSandbox} description={s.sandboxWarning}>
          <Switch
            aria-label={s.allowNoSandbox}
            checked={status.allowNoSandbox}
            disabled={disabled}
            onCheckedChange={preview.setAllowNoSandbox}
          />
        </SwitchRow>
      )}
      {status.state === "error" ? (
        <LaunchError preview={preview} strings={s} />
      ) : (
        <>
          <FieldRow label={s.status}>
            <Badge variant="running">{s.ready}</Badge>
          </FieldRow>
          <FieldRow
            label={s.browser}
            description={
              status.diagnostics?.missingJapaneseFont
                ? s.missingFont
                : undefined
            }
          >
            <span className="wrap-anywhere">
              {status.browserName ??
                (!system ? "Chrome for Testing" : status.browserPath)}{" "}
              {status.browserVersion}
            </span>
          </FieldRow>
          {status.source === "managed" &&
            status.diskUsageBytes !== undefined && (
              <FieldRow label={s.storage}>
                {previewCapacity(status.diskUsageBytes)}
              </FieldRow>
            )}
          <FieldRow label={t("Default Agent share permission")}>
            <Select
              disabled={disabled}
              value={status.defaultAgentPermission ?? "view"}
              onValueChange={(value) =>
                void preview.setDefaultAgentPermission(
                  value === "control" ? "control" : "view",
                )
              }
            >
              <SelectTrigger
                aria-label={t("Default Agent share permission")}
                className="max-w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(previewPermissions).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {t(label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
          {status.activeShares?.map((share) => (
            <FieldRow
              key={share.shareId}
              label={
                <span className="wrap-anywhere">
                  <Badge variant="running">{t("Sharing")}</Badge> {share.origin}
                </span>
              }
              description={[
                share.worktreePath,
                share.agentLabel,
                t(previewPermissions[share.permission]),
              ].join(" · ")}
            >
              <PreviewStopButton
                hostKey={preview.hostKey!}
                shareId={share.shareId}
                disabled={!connected}
              />
            </FieldRow>
          ))}
          <FieldRow label={s.data} description={s.clearScope}>
            <Button
              variant="outline"
              disabled={disabled || cleared}
              pending={pending === "browserPreview.clearData"}
              onClick={() =>
                sessions.length ? setConfirm("clear") : void clearData()
              }
            >
              {cleared ? s.cleared : s.clear}
            </Button>
          </FieldRow>
        </>
      )}
      <FieldRow>
        <Button
          variant="destructive"
          disabled={disabled}
          pending={pending === "browserPreview.uninstall"}
          onClick={() =>
            sessions.length ? setConfirm("uninstall") : void preview.uninstall()
          }
        >
          {system ? s.release : s.uninstall}
        </Button>
      </FieldRow>
      <Dialog
        open={!!confirm && connected && sessions.length > 0}
        onOpenChange={(open) => {
          if (!open) setConfirm(undefined);
        }}
      >
        <DialogContent aria-describedby={undefined} showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {clearing
                ? s.confirmClear
                : system
                  ? s.confirmRelease
                  : s.confirmUninstall}
            </DialogTitle>
          </DialogHeader>
          <ul className="divide-y text-sm wrap-anywhere">
            {sessions.map((session) => (
              <li key={session.sessionId} className="py-2">
                {session.clientLabel} {session.title}
                <div className="font-mono text-xs">
                  {compactPreviewAddress(session.url)}
                </div>
                <div className="text-xs text-muted-foreground">
                  {session.worktreePath}
                </div>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(undefined)}>
              {s.cancel}
            </Button>
            <Button
              variant="destructive"
              disabled={disabled}
              onClick={() => {
                setConfirm(undefined);
                if (clearing) void clearData();
                else void preview.uninstall(true);
              }}
            >
              {clearing
                ? s.forceClear
                : system
                  ? s.forceRelease
                  : s.forceUninstall}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
