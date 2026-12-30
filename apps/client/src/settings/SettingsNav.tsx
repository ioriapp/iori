import { useLayoutEffect, useRef, useState } from "react";
import {
  Bell,
  Keyboard,
  Monitor,
  Plus,
  Settings as SettingsIcon,
} from "lucide-react";
import { sidebarOrder, type FolderHistoryItem } from "@iori/protocol";
import {
  NavList,
  NavListSection,
  NavListItem,
} from "../components/NavList.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { TabsList, TabsTrigger } from "../components/ui/tabs.tsx";
import { AsyncState } from "../components/AsyncState.tsx";
import type { ConnectionState } from "../connection.ts";
import { native, type HostInfo } from "../native.ts";
import { NameEllipsis, PathEllipsis } from "../reading/PathEllipsis.tsx";
import {
  hostNeedsUpdate,
  useHostMaintenance,
  inProgress,
} from "../updates/host-controller.ts";
import { UpdateMark } from "../updates/UpdateSettings.tsx";
import type { SettingsSection, Translate } from "./shared.tsx";

export const sectionTitles: Record<SettingsSection, string> = {
  general: "General",
  display: "Display",
  notifications: "Notifications",
  keyboard: "Keyboard",
  browsers: "Browsers",
  mobileWebUi: "Mobile and WebUI",
  connection: "Connection",
  devices: "Devices",
  integrations: "Integrations",
  browserPreview: "Web Preview",
  storage: "Storage",
  version: "Version",
  commands: "Commands",
  files: "settings.files",
  git: "Git",
};
export const hostSections: SettingsSection[] = [
  "connection",
  "devices",
  "integrations",
  "browserPreview",
  "storage",
  "version",
];
export const workspaceSections: SettingsSection[] = [
  "commands",
  "files",
  "git",
];

export function scopeOf(section: SettingsSection) {
  if (hostSections.includes(section)) return "host";
  if (workspaceSections.includes(section)) return "workspace";
  if (section === "browsers" || section === "mobileWebUi") return "web";
  return "device";
}
export type WorkspaceOption = Pick<
  FolderHistoryItem,
  "workspacePath" | "kind"
> & { label: string };
export type Repositories = Record<
  string,
  { items?: WorkspaceOption[]; failed?: boolean }
>;
export function settingsHosts(state: ConnectionState, order?: string[]) {
  const compare = sidebarOrder(order ?? []);
  return [...(state.initial?.hosts ?? [])].sort((a, b) =>
    compare(a.publicKey, b.publicKey),
  );
}
export function hostStatus(state: ConnectionState, key: string) {
  if (state.connectedHosts.includes(key)) return "Connected";
  switch (state.hostConnectionPhase[key]) {
    case "connecting":
      return "Connecting";
    case "reconnecting":
      return "Reconnecting…";
    default:
      return "Disconnected";
  }
}
export function SettingsTabs({
  scope,
  hasUpdate,
  t,
}: {
  scope: string;
  hasUpdate: boolean;
  t: Translate;
}) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [scope]);
  return (
    <div className="shrink-0 overflow-x-auto border-b border-border px-4 mobile:px-1">
      <TabsList
        ref={list}
        variant="line"
        aria-label={t("Settings")}
        className="w-max border-b-0 [&>*]:flex-none [&>*]:gap-1 mobile:gap-0 mobile:[&>*]:min-h-touch-lg mobile:[&>*]:px-1.5"
      >
        <TabsTrigger value="device">
          {t(native.isProductWeb ? "This browser" : "This device")}
          {!native.isProductWeb && <UpdateMark t={t} />}
        </TabsTrigger>
        <TabsTrigger value="host">
          {t("Host")}
          <UpdateMark available={hasUpdate} t={t} />
        </TabsTrigger>
        <TabsTrigger value="workspace">{t("Workspace")}</TabsTrigger>
        <TabsTrigger
          value="web"
          data-iori-action={
            native.isProductWeb ? "settings-browsers" : "settings-mobile-webui"
          }
        >
          {t(native.isProductWeb ? "Browsers" : "Mobile and WebUI")}
        </TabsTrigger>
      </TabsList>
    </div>
  );
}

function HostRow({
  host,
  active,
  state,
  select,
  t,
}: {
  host: HostInfo;
  active: boolean;
  state: ConnectionState;
  select: () => void;
  t: Translate;
}) {
  const key = host.publicKey;
  const observed = state.observedHosts[key];
  const version = observed?.version ?? host.version;
  const status = useHostMaintenance(key)?.status;
  return (
    <NavListItem
      active={active}
      title={host.hostName}
      data-iori-host-key={key}
      onClick={select}
      label={<NameEllipsis text={host.hostName} />}
      description={
        <>
          {t(hostStatus(state, key))} {version && <> · {version}</>}
          {status?.kind === "update" && !status.plan && (
            <span
              className={
                status.phase === "failed"
                  ? "block text-status-failed-text"
                  : "block"
              }
            >
              {t(
                inProgress(status)
                  ? "Updating iori Host"
                  : status.phase === "succeeded"
                    ? "iori Host updated"
                    : "Could not update iori Host",
              )}
            </span>
          )}
        </>
      }
      trailing={<UpdateMark available={hostNeedsUpdate(observed)} t={t} />}
    />
  );
}

export function SettingsNav({
  current,
  returned,
  mobileInput,
  hosts,
  hostKey,
  state,
  repositoryPath,
  repositories,
  hasUnsavedChanges,
  onSelect,
  onRegisterNewHost,
  onRetry,
  updateCount,
  onBulkUpdate,
  t,
}: {
  current: SettingsSection;
  returned: boolean;
  mobileInput: boolean;
  hosts: HostInfo[];
  hostKey?: string;
  state: ConnectionState;
  repositoryPath?: string;
  repositories: Repositories;
  hasUnsavedChanges: boolean;
  onSelect: (section: SettingsSection, key?: string, path?: string) => void;
  onRegisterNewHost: () => void;
  onRetry: (key: string) => void;
  updateCount: number;
  onBulkUpdate: React.MouseEventHandler<HTMLButtonElement>;
  t: Translate;
}) {
  const [query, setQuery] = useState("");
  const scope = scopeOf(current);
  useLayoutEffect(() => {
    setQuery("");
  }, [scope, returned]);
  const notifications = (
    <NavListItem
      active={current === "notifications"}
      icon={Bell}
      label={t("Notifications")}
      data-iori-action="settings-notifications"
      onClick={() => onSelect("notifications")}
    />
  );
  return (
    <NavList aria-label={t("Settings")}>
      {scope === "device" && (
        <NavListSection>
          {!native.isProductWeb && (
            <>
              <NavListItem
                active={current === "general"}
                icon={SettingsIcon}
                label={t("General")}
                data-iori-action="settings-general"
                onClick={() => onSelect("general")}
                trailing={<UpdateMark t={t} />}
              />
              {notifications}
            </>
          )}
          <NavListItem
            active={current === "display"}
            icon={Monitor}
            label={t("Display")}
            data-iori-action="settings-display"
            onClick={() => onSelect("display")}
            trailing={
              hasUnsavedChanges && (
                <span
                  aria-label={t("Unsaved changes")}
                  className="size-2 shrink-0 rounded-full bg-status-waiting"
                />
              )
            }
          />
          {native.isProductWeb && notifications}
          {mobileInput && (
            <NavListItem
              active={current === "keyboard"}
              icon={Keyboard}
              label={t("Keyboard")}
              data-iori-action="settings-keyboard"
              onClick={() => onSelect("keyboard")}
            />
          )}
        </NavListSection>
      )}
      {scope === "host" && (
        <>
          <div className="flex flex-col gap-1.5">
            {hosts.length > 1 && updateCount > 0 && (
              <Button
                className="h-auto min-h-7 whitespace-normal"
                onClick={onBulkUpdate}
              >
                {t("Update all ({count})").replace(
                  "{count}",
                  String(updateCount),
                )}
              </Button>
            )}
            <Button
              variant="outline"
              className="h-auto min-h-7 whitespace-normal"
              onClick={onRegisterNewHost}
              data-iori-action="register-new-host"
            >
              <Plus />
              {t("Add Host")}
            </Button>
          </div>
          <NavListSection>
            {hosts.map((host) => (
              <HostRow
                key={host.publicKey}
                host={host}
                state={state}
                active={hostKey === host.publicKey}
                select={() => onSelect("connection", host.publicKey)}
                t={t}
              />
            ))}
          </NavListSection>
        </>
      )}
      {scope === "workspace" && (
        <>
          <Input
            type="search"
            placeholder={t("Search")}
            aria-label={t("Search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {hosts.map(({ publicKey: key, hostName }) => {
            const entry = repositories[key];
            const items = entry?.items?.filter(({ workspacePath }) =>
              (hostName + " " + workspacePath)
                .toLowerCase()
                .includes(query.trim().toLowerCase()),
            );
            if (query && !entry?.failed && items?.length === 0) return null;
            return (
              <NavListSection key={key} title={hostName}>
                <AsyncState
                  align="start"
                  mode={
                    entry?.failed
                      ? "error"
                      : !items
                        ? "loading"
                        : items.length
                          ? "ready"
                          : "empty"
                  }
                  t={t}
                  compact
                  emptyTitle={t("No workspaces are open on this Host.")}
                  errorTitle={t("Could not load workspaces. Try again.")}
                  onRetry={() => onRetry(key)}
                >
                  {null}
                </AsyncState>
                {items?.map(({ workspacePath: path, label }) => (
                  <NavListItem
                    key={path}
                    active={key === hostKey && path === repositoryPath}
                    title={path}
                    label={<NameEllipsis text={label} />}
                    description={<PathEllipsis path={path} />}
                    onClick={() => onSelect("commands", key, path)}
                  />
                ))}
              </NavListSection>
            );
          })}
        </>
      )}
    </NavList>
  );
}
