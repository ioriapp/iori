import { useRef } from "react";
import { ArrowLeft, Ellipsis } from "lucide-react";
import { Warning } from "../../components/flow/Notice.tsx";
import {
  FieldRow,
  PageHeader,
  SettingsSection,
} from "../../components/page-layout.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import type {
  WebSetupBrowser,
  WebSetupTailscaleStatus,
  WebSetupVerification,
} from "../../native.ts";
import { ErrorMessage, type Translate } from "../shared.tsx";
import { BrowserList } from "./BrowserList.tsx";
import {
  CopyValue,
  ForegroundWarning,
  invitationWarning,
  LingerWarning,
  LocalHostAccess,
} from "./Fields.tsx";
import {
  blocksInvitation,
  remoteFor,
  uncertain,
  verificationMessages,
  type Action,
  type Entry,
} from "./actions.ts";

export const addElsewhere = "Add a WebUI in another location…";
export type ManagementAction =
  | "invite"
  | "stop"
  | "start"
  | "restart"
  | "add"
  | "update"
  | "refresh"
  | "change"
  | "uninstall"
  | "browsers";

export function WebUiDetails({
  entry,
  localName,
  failed,
  added,
  busy,
  revision,
  verification,
  serve,
  t,
  dates,
  onOpenDevices,
  onCheck,
  onBack,
  onManage,
  onChangeDestination,
  onAdd,
  onRemove,
  onRevoke,
}: {
  entry: Entry;
  localName: string;
  failed: boolean;
  added: boolean;
  busy?: Action;
  revision: number;
  verification?: WebSetupVerification;
  serve?: WebSetupTailscaleStatus;
  t: Translate;
  dates: Intl.DateTimeFormat;
  onOpenDevices?: (key: string) => void;
  onCheck: () => void;
  onBack?: () => void;
  onManage: (action: ManagementAction) => void;
  onChangeDestination: () => void;
  onAdd: () => void;
  onRemove: () => void;
  onRevoke: (browser: WebSetupBrowser) => void;
}) {
  // Open the next dialog after the menu releases focus.
  const afterMenu = useRef<(() => void) | undefined>(undefined);
  const select = (action: () => void) => () => {
    afterMenu.current = action;
  };
  const { status, target, env } = entry;
  const ssh = target.kind === "ssh";
  const running = status?.running;
  const publicUrl = status?.publicUrl ?? target.publicUrl;
  const listen = status?.listen ?? target.listen;
  const localHost = status ? status.localHost : target.coLocatedHost;
  const known = !!status;
  const remote = remoteFor(entry);
  return (
    <>
      <PageHeader
        title={t("Mobile and WebUI")}
        back={
          onBack && (
            <Button variant="ghost" disabled={!!busy} onClick={onBack}>
              <ArrowLeft aria-hidden="true" />
              {t("Back to list")}
            </Button>
          )
        }
        description={t(invitationWarning)}
        actions={
          <Button
            disabled={
              running === false ||
              blocksInvitation(verification) ||
              !!busy ||
              (known && !publicUrl)
            }
            pending={busy === "issue"}
            onClick={() => onManage("invite")}
          >
            {t("Invite a new browser")}
          </Button>
        }
      />
      {(failed || status?.controlError) && (
        <Warning>
          <p>{t("Could not check the WebUI status.")}</p>
          <Button
            variant="outline"
            disabled={!!busy}
            pending={busy === "refresh"}
            onClick={() => onManage("refresh")}
          >
            {t(status?.controlError ? "Check again" : "Retry")}
          </Button>
        </Warning>
      )}
      <SettingsSection>
        <FieldRow>
          <div className="grid min-w-0 gap-1 text-sm wrap-anywhere">
            <span>{ssh ? target.sshDestination : localName}</span>
            {ssh && target.lastCheckedAt && (
              <span className="text-xs text-muted-foreground">
                {t("Last checked")} {dates.format(target.lastCheckedAt)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {ssh && (
              <Button
                variant="outline"
                disabled={!!busy}
                pending={busy === "refresh"}
                onClick={() => onManage("refresh")}
              >
                {t("Check status")}
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="icon"
                  variant="outline"
                  aria-label={t("More actions")}
                  disabled={!!busy}
                >
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                onCloseAutoFocus={(event) => {
                  const action = afterMenu.current;
                  if (!action) return;
                  afterMenu.current = undefined;
                  event.preventDefault();
                  action();
                }}
              >
                <DropdownMenuItem onSelect={select(() => onManage("change"))}>
                  {t("Change WebUI URL…")}
                </DropdownMenuItem>
                {ssh && (
                  <DropdownMenuItem onSelect={select(onChangeDestination)}>
                    {t("Change SSH destination…")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={select(onAdd)}>
                  {t(addElsewhere)}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {ssh && (
                  <DropdownMenuItem onSelect={select(onRemove)}>
                    {t("Remove from list…")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={select(() => onManage("uninstall"))}
                >
                  {t("Uninstall…")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </FieldRow>
        {env && env.linger !== "enabled" && (
          <div>
            <LingerWarning
              env={env}
              t={t}
              onCheck={() => onManage("refresh")}
              busy={!!busy}
            />
          </div>
        )}
        <FieldRow>
          {known && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant={running ? "running" : "neutral"}>
                {t(running ? "Running" : "Stopped")}
              </Badge>
              {status.version && (
                <span>
                  {t("Version")} {status.version}
                </span>
              )}
            </div>
          )}
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            {(!known || status.updateAvailable) && (
              <Button
                variant="outline"
                disabled={!!busy}
                onClick={() => onManage("update")}
              >
                {t("webSetup.update")}
              </Button>
            )}
            <Button
              variant="outline"
              disabled={!!busy}
              pending={busy === "stop" || busy === "start"}
              onClick={() => onManage(running === false ? "start" : "stop")}
            >
              {t(running === false ? "webSetup.start" : "Stop")}
            </Button>
            <Button
              variant="outline"
              disabled={running === false || !!busy}
              pending={busy === "restart"}
              onClick={() => onManage("restart")}
            >
              {t("command.restart")}
            </Button>
          </div>
        </FieldRow>
        {publicUrl && (
          <FieldRow stacked label={t("WebUI URL")}>
            <CopyValue value={publicUrl} label="Copy URL" t={t}>
              <Button
                variant="outline"
                disabled={(!ssh && !running) || !!busy}
                pending={busy === "check"}
                onClick={onCheck}
              >
                {t("Check again")}
              </Button>
            </CopyValue>
            {listen?.startsWith("0.0.0.0:") && (
              <p className="text-sm">
                {t("All IPv4 addresses (port {port})").replace(
                  "{port}",
                  listen.split(":")[1],
                )}
              </p>
            )}
            <ForegroundWarning serve={serve} t={t} />
            {verification &&
              (verification === "funnel_blocked" || uncertain(verification) ? (
                <Warning>{t(verificationMessages[verification])}</Warning>
              ) : verification === "ok" ? (
                <p role="status" className="text-xs text-status-running-text">
                  {t(verificationMessages.ok)}
                </p>
              ) : (
                <ErrorMessage message={t(verificationMessages[verification])} />
              ))}
          </FieldRow>
        )}
        {localHost && (
          <FieldRow
            label={<span className="wrap-anywhere">{localHost.hostName}</span>}
            description={
              added && !onOpenDevices && !ssh
                ? t("Register this Host with this app to open Devices.")
                : running !== false &&
                  !added && <LocalHostAccess host={localHost} t={t} />
            }
          >
            {added ? (
              <>
                <Badge variant="outline">{t("webSetup.added")}</Badge>
                {(!ssh || onOpenDevices) && (
                  <Button
                    variant="outline"
                    disabled={!onOpenDevices}
                    onClick={() => onOpenDevices?.(localHost.publicKey)}
                  >
                    {t("Open Devices")}
                  </Button>
                )}
              </>
            ) : (
              <Button
                variant="outline"
                disabled={running === false || !!busy}
                pending={busy === "add"}
                onClick={() => onManage("add")}
              >
                {t("Add this Host")}
              </Button>
            )}
          </FieldRow>
        )}
      </SettingsSection>
      {running && (!ssh || remote) ? (
        <BrowserList
          revision={revision}
          remote={remote}
          t={t}
          dates={dates}
          disabled={!!busy}
          onRevoke={onRevoke}
        />
      ) : (
        ssh &&
        !known && (
          <SettingsSection>
            <FieldRow>
              <Button
                variant="outline"
                disabled={!!busy}
                onClick={() => onManage("browsers")}
              >
                {t("Check registered browsers")}
              </Button>
            </FieldRow>
          </SettingsSection>
        )
      )}
    </>
  );
}
