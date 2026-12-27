import {
  Bell,
  Blocks,
  Cable,
  FileText,
  GitBranch,
  Keyboard,
  Monitor,
  Package,
  Play,
  Plus,
  Settings as SettingsIcon,
  Smartphone,
  Terminal,
  Globe,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  sidebarOrder,
  type FolderHistoryItem,
  type HostInfo,
} from "@iori/protocol";
import { cn } from "cn";
import { connection, type ConnectionState } from "../connection.ts";
import { native } from "../native.ts";
import { NameEllipsis } from "../reading/PathEllipsis.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.tsx";
import { hostNeedsUpdate } from "../updates/host-controller.ts";
import { UpdateMark } from "../updates/UpdateSettings.tsx";
import type { Preferences, SettingsSection, Translate } from "./shared.tsx";

export const hostSections: {
  id: Exclude<
    SettingsSection,
    | "general"
    | "browsers"
    | "mobileWebUi"
    | "notifications"
    | "display"
    | "keyboard"
    | "commands"
    | "files"
    | "git"
  >;
  title: string;
  icon: LucideIcon;
  action: string;
}[] = [
  {
    id: "connection",
    title: "Connection",
    icon: Cable,
    action: "open-connection",
  },
  { id: "devices", title: "Devices", icon: Terminal, action: "open-devices" },
  {
    id: "integrations",
    title: "Integrations",
    icon: Blocks,
    action: "open-integrations",
  },
  {
    id: "browserPreview",
    title: "Web Preview",
    icon: Globe,
    action: "open-browser-preview",
  },
  {
    id: "version",
    title: "Version",
    icon: Package,
    action: "open-host-version",
  },
];

// Selects on the sidebar surface: no card fill, a quiet sidebar hairline.
const navSelectClass =
  "w-full min-w-0 justify-between border-sidebar-border bg-transparent text-xs hover:bg-sidebar-accent/70 dark:bg-transparent dark:hover:bg-sidebar-accent/70";

export type WorkspaceOption = Pick<
  FolderHistoryItem,
  "workspacePath" | "kind"
> & {
  label: string;
};

export function settingsHosts(state: ConnectionState, hostOrder?: string[]) {
  const compare = sidebarOrder(hostOrder ?? []);
  const hosts = (state.initial?.hosts ?? [])
    .map(({ publicKey, hostName }) => ({
      publicKey,
      hostName,
      needsUpdate: hostNeedsUpdate(state.observedHosts[publicKey]),
    }))
    .sort((a, b) => compare(a.publicKey, b.publicKey));
  const selected = hosts.find(
    (item) => item.publicKey === state.host?.publicKey,
  );
  const updateHost = selected?.needsUpdate
    ? selected
    : hosts.find((item) => item.needsUpdate);
  return { hosts, selected, updateHost };
}

function NavItemButton({
  active,
  icon: Icon,
  label,
  action,
  onClick,
  trailing,
}: {
  active: boolean;
  icon: LucideIcon;
  label: string;
  action: string;
  onClick: () => void;
  trailing?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      data-active={active || undefined}
      aria-current={active ? "page" : undefined}
      data-iori-action={action}
      title={label}
      onClick={onClick}
      className={cn(
        "relative flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 text-left text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
        "min-h-11 desktop:min-h-0 desktop:h-7 desktop:pointer-coarse:min-h-[40px]",
        active
          ? "text-foreground desktop:rounded-l-none desktop:bg-sidebar-accent desktop:before:pointer-events-none desktop:before:absolute desktop:before:inset-y-0 desktop:before:left-0 desktop:before:w-0.5 desktop:before:bg-primary"
          : "text-sidebar-foreground/85 [@media(hover:hover)]:hover:bg-sidebar-accent/70 [@media(hover:hover)]:hover:text-foreground",
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Icon
          className={cn(
            "size-3.5 shrink-0",
            active
              ? "text-muted-foreground desktop:text-primary"
              : "text-muted-foreground",
          )}
          aria-hidden="true"
        />
        <span className="truncate">{label}</span>
      </span>
      {trailing}
    </button>
  );
}

export function SettingsNav({
  current,
  webSetupSupported,
  mobileInput,
  mobileDetail,
  host,
  state,
  preferences,
  repository,
  repositoryItems,
  hasUnsavedChanges,
  onSectionChange,
  onRegisterNewHost,
  onRepositoryChange,
  onLeave,
  t,
}: {
  current: SettingsSection;
  webSetupSupported: boolean;
  mobileInput: boolean;
  mobileDetail: boolean;
  host?: HostInfo;
  state: ConnectionState;
  preferences: Preferences;
  repository?: WorkspaceOption;
  repositoryItems: WorkspaceOption[];
  hasUnsavedChanges: boolean;
  onSectionChange: (section: SettingsSection) => void;
  onRegisterNewHost: () => void;
  onRepositoryChange: (path: string) => void;
  onLeave: (action: () => void) => void;
  t: Translate;
}) {
  const { hosts, selected, updateHost } = settingsHosts(
    state,
    preferences.hostOrder,
  );
  const dirtyDot = (sectionId: SettingsSection) =>
    hasUnsavedChanges && current === sectionId ? (
      <span
        aria-label={t("Unsaved changes")}
        className="size-2 shrink-0 rounded-full bg-status-waiting"
      />
    ) : null;

  const notifications = (
    <NavItemButton
      active={current === "notifications"}
      icon={Bell}
      label={t("Notifications")}
      action="settings-notifications"
      onClick={() => onSectionChange("notifications")}
    />
  );

  return (
    <nav
      aria-label={t("Settings")}
      className={cn(
        "flex shrink-0 flex-col gap-4 overflow-y-auto bg-sidebar p-2.5 desktop:w-[min(13.5rem,32%)] desktop:border-r desktop:border-border",
        "mobile:w-full mobile:bg-background mobile:px-4 mobile:pt-4 mobile:pb-12",
        mobileDetail && "mobile:hidden",
      )}
    >
      {/* This device */}
      <div className="flex flex-col gap-0.5">
        <div
          className="truncate px-2 py-1 text-2xs font-semibold text-muted-foreground"
          title={t("This device")}
        >
          {t("This device")}
        </div>
        {!native.isProductWeb && (
          <>
            <NavItemButton
              active={current === "general"}
              icon={SettingsIcon}
              label={t("General")}
              action="settings-general"
              onClick={() => onSectionChange("general")}
              trailing={<UpdateMark t={t} />}
            />
            {notifications}
          </>
        )}
        <NavItemButton
          active={current === "display"}
          icon={Monitor}
          label={t("Display")}
          action="settings-display"
          onClick={() => onSectionChange("display")}
          trailing={dirtyDot("display")}
        />
        {webSetupSupported && (
          <NavItemButton
            active={current === "mobileWebUi"}
            icon={Smartphone}
            label={t("Mobile and WebUI")}
            action="settings-mobile-webui"
            onClick={() => onSectionChange("mobileWebUi")}
          />
        )}
        {native.isProductWeb && notifications}
        {native.isProductWeb && (
          <NavItemButton
            active={current === "browsers"}
            icon={Globe}
            label={t("Browsers")}
            action="settings-browsers"
            onClick={() => onSectionChange("browsers")}
          />
        )}
        {mobileInput && (
          <NavItemButton
            active={current === "keyboard"}
            icon={Keyboard}
            label={t("Keyboard")}
            action="settings-keyboard"
            onClick={() => onSectionChange("keyboard")}
          />
        )}
      </div>

      {/* Host */}
      {host && (
        <div className="flex flex-col gap-1.5">
          <div
            className="truncate px-2 py-0.5 text-2xs font-semibold text-muted-foreground"
            title={t("Host")}
          >
            {t("Host")}
          </div>
          <NavItemButton
            active={false}
            icon={Plus}
            label={t("Add iori Host")}
            action="register-new-host"
            onClick={() => onLeave(onRegisterNewHost)}
          />
          <Select
            value={host.publicKey}
            onValueChange={(value) => {
              if (value !== host.publicKey)
                onLeave(() => {
                  void connection.selectHost(value);
                });
            }}
          >
            <SelectTrigger
              className={navSelectClass}
              aria-label={t("Host")}
              // NameEllipsis includes an invisible copy for sizing. Keep the
              // full title instead of deriving it from the trigger's textContent.
              title={host.hostName}
              onPointerEnter={undefined}
              onFocus={undefined}
              data-iori-action="settings-host-select"
              data-iori-host-key={host.publicKey}
            >
              <SelectValue>
                <NameEllipsis text={host.hostName} />
              </SelectValue>
              <UpdateMark t={t} available={Boolean(updateHost)} />
            </SelectTrigger>
            <SelectContent className="max-w-(--radix-select-content-available-width)">
              {hosts.map((item) => (
                <SelectItem
                  key={item.publicKey}
                  value={item.publicKey}
                  data-iori-host-key={item.publicKey}
                  className="whitespace-normal [overflow-wrap:anywhere]"
                >
                  {item.hostName}
                  <UpdateMark t={t} available={item.needsUpdate} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex flex-col gap-0.5">
            {hostSections.map(({ id, title: label, icon, action }) => (
              <NavItemButton
                key={id}
                active={current === id}
                icon={icon}
                label={t(label)}
                action={action}
                onClick={() => {
                  onSectionChange(id);
                  connection.clearError();
                }}
                trailing={
                  <span className="flex shrink-0 items-center gap-1.5">
                    {id === "version" && (
                      <UpdateMark
                        t={t}
                        available={Boolean(selected?.needsUpdate)}
                      />
                    )}
                    {dirtyDot(id)}
                  </span>
                }
              />
            ))}
          </div>
        </div>
      )}

      {/* Workspace */}
      {host && (
        <div className="flex flex-col gap-1.5">
          <div
            className="truncate px-2 py-0.5 text-2xs font-semibold text-muted-foreground"
            title={t("Workspace")}
          >
            {t("Workspace")}
          </div>
          {repository && (
            <Select
              value={repository.workspacePath}
              onValueChange={(value) => {
                if (value === repository.workspacePath) return;
                const change = () => onRepositoryChange(value);
                if (
                  current === "git" ||
                  current === "commands" ||
                  current === "files"
                )
                  onLeave(change);
                else change();
              }}
            >
              <SelectTrigger
                className={navSelectClass}
                aria-label={t("Workspace")}
                data-iori-action="settings-repository-select"
                title={repository.workspacePath}
              >
                <SelectValue>{repository.label}</SelectValue>
              </SelectTrigger>
              <SelectContent className="max-w-(--radix-select-content-available-width)">
                {repositoryItems.map((item) => (
                  <SelectItem
                    key={item.workspacePath}
                    value={item.workspacePath}
                    data-iori-repository-path={item.workspacePath}
                    className="whitespace-normal [overflow-wrap:anywhere]"
                  >
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <div className="flex flex-col gap-0.5">
            <NavItemButton
              active={current === "commands"}
              icon={Play}
              label={t("Commands")}
              action="open-workspace-commands"
              onClick={() => onSectionChange("commands")}
              trailing={dirtyDot("commands")}
            />
            <NavItemButton
              active={current === "files"}
              icon={FileText}
              label={t("settings.files")}
              action="open-workspace-files"
              onClick={() => onSectionChange("files")}
              trailing={dirtyDot("files")}
            />
            <NavItemButton
              active={current === "git"}
              icon={GitBranch}
              label="Git"
              action="open-repository-git"
              onClick={() => onSectionChange("git")}
              trailing={dirtyDot("git")}
            />
          </div>
        </div>
      )}
    </nav>
  );
}
