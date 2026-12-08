import type { ReactNode } from "react";
import type {
  CliSummary,
  HostInfo,
  Team,
  TerminalShell,
  TerminalSummary,
  WorkspaceCommand,
} from "@iori/protocol";
import { CliLauncher, type ShellStatus } from "../CliLauncher.tsx";
import { ScrollArea } from "../components/ui/scroll-area.tsx";
import { SidebarTrigger } from "../components/ui/sidebar.tsx";
import type { DropDirection } from "../DockLayout.tsx";
import type { createWorkspaceDockAdapter } from "../workspace-dock-adapter.ts";
import type { TeamToOpen } from "./types.ts";
import type { CommandsStatus } from "./use-workspace-commands.ts";

export function WorkspaceLauncher({
  large,
  startTabId,
  launchingItem,
  reloadClis,
  currentHostKey,
  active,
  hosts,
  dock,
  shells,
  clis,
  cliError,
  defaultShellId,
  shellStatus,
  commands,
  commandsStatus,
  commandTerminals,
  t,
  setShellPickerOpen,
  setTeamToOpen,
  openTeams,
  openWorkspaceCommands,
  createTerminal,
  runCommand,
  restartCommand,
  stopCommand,
  openTerminal,
  loadTerminals,
  reloadCommands,
  chooseShell,
}: {
  large: boolean;
  startTabId?: string;
  launchingItem?: string;
  reloadClis: () => void;
  currentHostKey: string;
  active: boolean;
  hosts: HostInfo[];
  dock: ReturnType<typeof createWorkspaceDockAdapter>;
  shells: TerminalShell[];
  clis: CliSummary[];
  cliError?: boolean;
  defaultShellId?: string;
  shellStatus: ShellStatus;
  commands: WorkspaceCommand[];
  commandsStatus: CommandsStatus;
  commandTerminals: TerminalSummary[];
  t: (key: string) => string;
  setShellPickerOpen: (open: boolean) => void;
  setTeamToOpen: (value: TeamToOpen | undefined) => void;
  openTeams: (host: HostInfo, page?: "agents" | "teams") => void;
  openWorkspaceCommands: () => void;
  createTerminal: (
    shellId?: string,
    groupId?: string,
    direction?: DropDirection,
    cli?: CliSummary,
    team?: Team,
    startTabId?: string,
  ) => Promise<void>;
  runCommand: (
    command: WorkspaceCommand,
    groupId?: string,
    direction?: DropDirection,
    startTabId?: string,
  ) => Promise<void>;
  restartCommand: (terminalId: string) => Promise<boolean>;
  stopCommand: (terminalId: string) => Promise<boolean>;
  openTerminal: (
    summary: TerminalSummary,
    groupId?: string,
    direction?: DropDirection,
    launch?: { startTabId?: string },
  ) => void;
  loadTerminals: (hostKey: string) => Promise<void>;
  reloadCommands: () => Promise<void>;
  chooseShell: (shell: TerminalShell) => void;
}) {
  return (
    <CliLauncher
      pending={launchingItem}
      onOpen={reloadClis}
      hostKey={currentHostKey}
      active={active}
      onOpenTeams={(teamId) => {
        setShellPickerOpen(false);
        const host = hosts.find((item) => item.publicKey === currentHostKey);
        if (host) {
          setTeamToOpen(
            teamId
              ? { hostKey: host.publicKey, teamId, nonce: Date.now() }
              : undefined,
          );
          openTeams(host, "teams");
        }
      }}
      onTeam={(team) => {
        const pending = dock.pendingPosition;
        dock.pendingPosition = undefined;
        void createTerminal(
          undefined,
          pending?.groupId,
          pending?.direction,
          undefined,
          team,
          startTabId,
        );
      }}
      t={t}
      large={large}
      shells={shells}
      clis={clis}
      cliError={cliError}
      onCli={(cli) => {
        const pending = dock.pendingPosition;
        dock.pendingPosition = undefined;
        void createTerminal(
          undefined,
          pending?.groupId,
          pending?.direction,
          cli,
          undefined,
          startTabId,
        );
      }}
      onAddCli={() => {
        setShellPickerOpen(false);
        const host = hosts.find((item) => item.publicKey === currentHostKey);
        if (host) openTeams(host, "agents");
      }}
      defaultShellId={defaultShellId}
      status={shellStatus}
      commands={commands}
      commandsStatus={commandsStatus}
      commandTerminals={commandTerminals}
      onRunCommand={(command) => {
        const pending = dock.pendingPosition;
        dock.pendingPosition = undefined;
        void runCommand(
          command,
          pending?.groupId,
          pending?.direction,
          startTabId,
        );
      }}
      onRestartCommand={(terminalId) => {
        void restartCommand(terminalId);
      }}
      onStopCommand={(terminalId) => {
        void stopCommand(terminalId);
      }}
      onOpenTerminal={(terminal) => {
        setShellPickerOpen(false);
        const pending = dock.pendingPosition;
        dock.pendingPosition = undefined;
        openTerminal(
          terminal,
          pending?.groupId,
          pending?.direction,
          startTabId ? { startTabId } : undefined,
        );
      }}
      onEditCommands={() => {
        setShellPickerOpen(false);
        openWorkspaceCommands();
      }}
      onRetry={() => {
        if (currentHostKey) void loadTerminals(currentHostKey);
        void reloadClis();
        void reloadCommands();
      }}
      onShell={
        startTabId
          ? (shell) =>
              void createTerminal(
                shell.id,
                undefined,
                undefined,
                undefined,
                undefined,
                startTabId,
              )
          : chooseShell
      }
    />
  );
}

export function WorkspaceStartScreen({
  title,
  hostName,
  children,
}: {
  title: string;
  hostName: string;
  children: ReactNode;
}) {
  return (
    <ScrollArea
      type="auto"
      className="h-full min-h-0 w-full flex-1 [&_[data-slot=scroll-area-viewport]>div]:flex! [&_[data-slot=scroll-area-viewport]>div]:min-h-full"
    >
      <section
        className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-start gap-2 overflow-visible px-4 py-5 md:[justify-content:safe_center] md:p-8 [&>*]:shrink-0 [&_.cli-launcher]:w-full md:[&_.cli-launcher]:max-w-[40rem]"
        data-iori-view="workspace-start"
      >
        <h1 className="mt-9 mb-0 font-heading text-xl font-semibold text-foreground md:mt-0">
          {title}
        </h1>
        <p className="m-0 mb-4 text-sm text-muted-foreground md:mb-5">
          {hostName}
        </p>
        {children}
      </section>
    </ScrollArea>
  );
}

export function WorkspaceEmptySurface({
  message,
  toggleLabel,
}: {
  message: string;
  toggleLabel: string;
}) {
  return (
    <>
      <SidebarTrigger
        className="absolute top-1 left-1 z-[2]"
        data-iori-action="sidebar-toggle"
        aria-label={toggleLabel}
      />
      <section className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-start gap-2 overflow-auto px-4 py-5 md:[justify-content:safe_center] md:p-8 [&>*]:shrink-0">
        <p className="m-0 mb-4 text-sm text-muted-foreground md:mb-5">
          {message}
        </p>
      </section>
    </>
  );
}

export function WorkspaceInlineAlert({ children }: { children: ReactNode }) {
  return (
    <div
      className="m-2 flex items-center justify-between gap-3 rounded-md border border-status-failed-border bg-status-failed-bg/35 px-3 py-2 text-sm text-status-failed-text [&_p]:m-0"
      role="alert"
    >
      {children}
    </div>
  );
}
