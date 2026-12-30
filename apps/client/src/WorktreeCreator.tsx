import { pickerClis } from "./cli-list.ts";
import { pickerTeams } from "./teams/team-data.ts";
import { requestTeamsList } from "./teams/teams-list-cache.ts";
import { type ComponentProps, useEffect, useId, useRef, useState } from "react";
import { cn } from "cn";
import { GitBranch, X } from "lucide-react";
import { namedWorktreeSlug } from "@iori/protocol";
import type {
  CliListResult,
  FolderHistoryItem,
  HostInfo,
  ResultByMethod,
  TeamList,
  TerminalSummary,
  WorktreeCreation,
} from "@iori/protocol";
import { connection } from "./connection.ts";
import { randomUuid } from "./random-uuid.ts";
import { CliLauncher, LauncherLoading } from "./CliLauncher.tsx";
import { MiddleEllipsis } from "./MiddleEllipsis.tsx";
import { useIsMobile } from "./hooks/use-mobile.ts";
import { basename } from "./workspace-panel.tsx";
import { Button } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  dialogScrollClass,
} from "./components/ui/dialog.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectLabel,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";

const nameConflictError =
  "That branch or folder already exists. Choose another name.";
const invalidNameError =
  "This name cannot be used for a branch. Choose another name.";

/** Values the screen opens with, as "Start with this Issue" fills them. */
export type WorktreePrefill = {
  name: string;
  instruction: string;
  issue?: { number: number; title: string };
};
type Props = {
  host: HostInfo;
  folder: FolderHistoryItem;
  prefill?: WorktreePrefill;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: (
    terminal: TerminalSummary,
    path: string,
    setupWorktree: boolean,
  ) => void;
  onAddCli: () => void;
  onOpenTeams: (teamId?: string) => void;
  t: (key: string) => string;
};
export function WorktreeCreator({
  host,
  folder,
  prefill,
  open,
  onOpenChange,
  onStarted,
  onAddCli,
  onOpenTeams,
  t,
}: Props) {
  const [options, setOptions] = useState<ResultByMethod["worktrees.options"]>();
  const [clis, setClis] = useState<CliListResult>();
  const [rawTeams, setRawTeams] = useState<TeamList>();
  const [teams, setTeams] = useState<TeamList>();
  const [terminals, setTerminals] = useState<ResultByMethod["terminal.list"]>();
  const [terminalStatus, setTerminalStatus] = useState<
    "loading" | "loaded" | "error"
  >("loading");
  const [name, setName] = useState(prefill?.name ?? "");
  const worktreeName = namedWorktreeSlug(name);
  const [instruction, setInstruction] = useState(prefill?.instruction ?? "");
  const [editedCommand, setEditedCommand] = useState<string>();
  const savedCommand = options?.setupCommand ?? "";
  const setupCommand = editedCommand ?? savedCommand;
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const lastField = useRef<HTMLElement | null>(null);
  const [base, setBase] = useState("");
  const [choice, setChoice] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  // The pressed action while it waits for the Host: "create", "here", "check",
  // or the launcher item (`cli:…`, `team:…`, `shell:…`).
  const [pressed, setPressed] = useState<string>();
  const busy = pressed !== undefined;
  const [creationId, setCreationId] = useState<string>();
  const creationAttempt = useRef<string>(undefined);
  const [createdPath, setCreatedPath] = useState<string>();
  const instructionInput = useRef<HTMLTextAreaElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const git = folder.kind === "git";
  const newWorktree = git && !createdPath;
  const mobile = useIsMobile();
  const mobileStart = mobile && newWorktree;
  const canClose = mobileStart || !busy;
  const split = git && !mobile;
  const dirty =
    newWorktree &&
    !busy &&
    !creationId &&
    (name !== (prefill?.name ?? "") ||
      instruction !== (prefill?.instruction ?? "") ||
      setupCommand !== savedCommand);
  const repository = `${host.hostName} › ${basename(folder.workspacePath)}`;
  const mainBranch = folder.worktrees?.find((item) => item.primary)?.branch;
  const mainLocation = mainBranch
    ? `${repository} › ${mainBranch}`
    : repository;
  const mainPath = options?.mainPath ?? folder.path;
  const destinationId = useId();
  const launchableClis = pickerClis(clis?.clis ?? []);
  const noChoices =
    !loading &&
    clis &&
    teams &&
    !launchableClis.length &&
    !teams.teams.some(({ saved }) => saved.parent.cli);
  const noCommits = git && !loading && !!options?.noCommits;
  const canCreate =
    !loading &&
    !busy &&
    !noChoices &&
    !!choice &&
    !!options &&
    !options.noCommits;
  const alert =
    error ||
    (noCommits ? "Make the first commit, then you can create a worktree." : "");
  useEffect(() => {
    if (error === nameConflictError || error === invalidNameError)
      nameInput.current?.scrollIntoView({ block: "nearest" });
  }, [error]);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoading(true);
    setTerminalStatus("loading");
    void Promise.all([
      connection.requestHost(host.publicKey, "cli.list", {}),
      requestTeamsList(host.publicKey),
      git
        ? connection.requestHost(host.publicKey, "worktrees.options", {
            path: folder.workspacePath,
          })
        : Promise.resolve(undefined),
      git
        ? Promise.resolve(undefined)
        : connection
            .requestHost(host.publicKey, "terminal.list", {})
            .catch(() => undefined),
    ])
      .then(([cli, team, opts, terminal]) => {
        if (!current) return;
        if (!git) {
          if (terminal?.ok) setTerminals(terminal.result);
          setTerminalStatus(terminal?.ok ? "loaded" : "error");
        }
        if (!cli?.ok || !team?.ok || (git && !opts?.ok)) {
          setError("Could not load choices. Retry.");
          return;
        }
        // Only CLIs found on this Host can be launched.
        setClis(cli.result);
        setRawTeams(team.result);
        setTeams({ ...team.result, teams: pickerTeams(team.result.teams) });
        if (opts?.ok) {
          setOptions(opts.result);
          setBase((value) => value || opts.result.defaultBranch);
        }
        const launchable = pickerClis(cli.result.clis);
        const defaultCli =
          launchable.find((item) => item.id === cli.result.lastUsedId) ??
          launchable[0];
        const selectableTeams = pickerTeams(team.result.teams);
        const defaultTeam = selectableTeams.find(
          (item) => item.saved.id === team.result.defaultTeam,
        );
        const selectedTeam = defaultTeam?.saved.parent.cli
          ? defaultTeam
          : defaultTeam
            ? selectableTeams.find((item) => item.saved.parent.cli)
            : undefined;
        const selection = selectedTeam
          ? `team:${selectedTeam.saved.id}`
          : defaultCli
            ? `cli:${defaultCli.id}`
            : "";
        setChoice((value) =>
          value.startsWith("team:") &&
          !selectableTeams.some(
            (item) => item.saved.id === value.slice(5) && item.saved.parent.cli,
          )
            ? selection
            : value || selection,
        );
        setError((value) =>
          value === "Could not load choices. Retry." ? "" : value,
        );
      })
      .catch(() => {
        if (current) setError("Could not load choices. Retry.");
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [host.publicKey, folder.workspacePath, git, reload, open]);

  const launch = async (
    path: string,
    selected = choice,
    setupWorktree = false,
  ) => {
    // An empty first instruction sends nothing (worktrees.md).
    const first = git && instruction.trim() ? { instruction } : {};
    const result = await (
      selected.startsWith("team:")
        ? connection.requestHost(host.publicKey, "team.launch", {
            cwd: path,
            teamId: selected.slice(5),
            setupWorktree,
            ...first,
          })
        : selected.startsWith("shell:")
          ? connection.requestHost(host.publicKey, "terminal.create", {
              cwd: path,
              shell: selected.slice(6),
            })
          : connection.requestHost(host.publicKey, "cli.launch", {
              cwd: path,
              cliId: selected.slice(4),
              setupWorktree,
              ...first,
            })
    ).catch(() => undefined);
    if (result?.ok) {
      onStarted(result.result.terminal, path, setupWorktree);
      onOpenChange(false);
    } else
      setError(
        !result
          ? "Could not connect to the Host."
          : selected.startsWith("shell:")
            ? "Could not start the shell."
            : "Could not start the CLI or team. Check its settings and try again.",
      );
  };
  const acceptCreation = async (result: WorktreeCreation) => {
    if (result.state === "created" && result.path) {
      setCreatedPath(result.path);
      creationAttempt.current = undefined;
      setCreationId(undefined);
      await launch(result.path, choice, true);
    } else if (result.state === "failed") {
      creationAttempt.current = undefined;
      setCreationId(undefined);
      setError(
        result.error === "name_conflict"
          ? nameConflictError
          : result.error === "invalid_name"
            ? invalidNameError
            : "Could not create the worktree. Check the repository and try again.",
      );
    }
  };
  const start = async (
    here: boolean,
    selected = choice,
    action = here ? "here" : "create",
  ) => {
    setPressed(action);
    setError("");
    try {
      if (here || createdPath)
        await launch(createdPath ?? mainPath, selected, !!createdPath);
      else {
        const id = creationAttempt.current ?? randomUuid();
        creationAttempt.current = id;
        setCreationId(id);
        const response = await connection.requestHost(
          host.publicKey,
          "worktrees.create",
          { path: folder.workspacePath, name, baseBranch: base, setupCommand },
          id,
        );
        if (response?.ok) await acceptCreation(response.result);
        else if (response) {
          creationAttempt.current = undefined;
          setCreationId(undefined);
          setError(
            "Could not create the worktree. Check the repository and try again.",
          );
        }
      }
    } catch {
      /* Keep the creation receipt for a read-only reconciliation. */
    } finally {
      setPressed(undefined);
    }
  };
  const check = async () => {
    if (!creationId) return;
    setPressed("check");
    setError("");
    try {
      const response = await connection
        .requestHost(host.publicKey, "worktrees.creation", { creationId })
        .catch(() => undefined);
      if (response?.ok) {
        if (response.result.creation)
          await acceptCreation(response.result.creation);
        else setCreationId(undefined); // No receipt: allow an explicit retry with the same operation ID.
      } else setError("Could not check the creation result.");
    } finally {
      setPressed(undefined);
    }
  };
  const close = () => {
    lastField.current = null;
    setConfirmDiscard(false);
    // Keep the receipt or created path so the user can resume after closing.
    if (!busy && !creationId && !createdPath) {
      setName(prefill?.name ?? "");
      setInstruction(prefill?.instruction ?? "");
      setEditedCommand(undefined);
      setBase("");
      setChoice("");
      setError("");
      setOptions(undefined);
      creationAttempt.current = undefined;
    }
    onOpenChange(false);
  };
  const requestClose = () => {
    if (dirty) setConfirmDiscard(true);
    else close();
  };
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value && canClose) requestClose();
        }}
      >
        <CreatorContent
          git={git}
          onInteractOutside={(event) => {
            if (dirty || busy) event.preventDefault();
          }}
          onEscapeKeyDown={(event) => {
            if (!canClose) event.preventDefault();
          }}
          className={mobileStart ? "gap-2.5" : undefined}
          onKeyDown={(event) => {
            if (
              git &&
              event.key === "Enter" &&
              (event.ctrlKey || event.metaKey) &&
              !event.defaultPrevented &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229 &&
              canCreate &&
              !(creationId && pressed !== "create")
            ) {
              event.preventDefault();
              void start(false);
            }
          }}
          onOpenAutoFocus={(event) => {
            // On phones, opening the keyboard would hide the buttons below.
            if (mobile) {
              event.preventDefault();
              (event.target as HTMLElement).focus({ preventScroll: true });
            } else if (
              git &&
              instructionInput.current &&
              !instructionInput.current.disabled
            ) {
              event.preventDefault();
              instructionInput.current.focus();
            }
          }}
          showCloseButton={false}
          data-iori-view="worktree-create"
        >
          <DialogHeader
            className={cn(
              "min-w-0 shrink-0 short-landscape:flex-row short-landscape:items-center short-landscape:gap-4",
              mobileStart &&
                "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-y-0 short-landscape:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]",
            )}
          >
            <DialogTitle
              className={
                newWorktree ? "min-w-0 short-landscape:flex-1" : "shrink-0"
              }
              title={
                newWorktree
                  ? prefill?.issue
                    ? `${t("Start with this Issue")} #${prefill.issue.number} ${prefill.issue.title}`
                    : repository
                  : undefined
              }
            >
              {newWorktree ? (
                prefill?.issue ? (
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="shrink-0">
                      {t("Start with this Issue")}
                    </span>
                    <span className="min-w-0 truncate text-sm font-normal text-muted-foreground">
                      #{prefill.issue.number} {prefill.issue.title}
                    </span>
                  </span>
                ) : (
                  <>
                    <span className="sr-only">{t("New worktree")} </span>
                    <MiddleEllipsis
                      text={repository}
                      className="block min-w-0 flex-1 overflow-hidden whitespace-nowrap"
                    />
                  </>
                )
              ) : (
                t(createdPath ? "Worktree created" : "Start CLI or team")
              )}
            </DialogTitle>
            <DialogDescription
              className={cn(
                "flex min-w-0 items-center gap-2 short-landscape:flex-1 short-landscape:text-xs",
                mobileStart
                  ? "col-span-full font-mono text-xs short-landscape:col-span-1"
                  : "short-landscape:mr-11",
              )}
              title={createdPath ?? folder.workspacePath}
            >
              <MiddleEllipsis
                text={createdPath ?? folder.workspacePath}
                className="min-w-0 flex-1 overflow-hidden whitespace-nowrap"
              />
              {newWorktree && base && (
                <span className="hidden min-w-0 flex-1 items-center gap-2 short-landscape:flex">
                  <MiddleEllipsis
                    text={base}
                    className="min-w-0 flex-1 overflow-hidden whitespace-nowrap"
                  />
                  {name && (
                    <>
                      →
                      <MiddleEllipsis
                        text={name}
                        className="min-w-0 flex-1 overflow-hidden font-medium whitespace-nowrap text-foreground"
                      />
                    </>
                  )}
                </span>
              )}
            </DialogDescription>
            {mobileStart && (
              <Button
                className="col-start-2 row-start-1 px-1 text-sm text-link short-landscape:col-start-3"
                data-slot="dialog-close"
                variant="ghost"
                data-iori-action="worktree-create-close"
                onClick={requestClose}
              >
                {t(busy || creationId ? "Close" : "Cancel")}
              </Button>
            )}
          </DialogHeader>
          {!mobileStart && (
            <Button
              disabled={busy}
              className="absolute top-2 right-2"
              data-slot="dialog-close"
              variant="ghost"
              size="icon"
              aria-label={t("Close")}
              title={t("Close")}
              data-iori-action="worktree-create-close"
              onClick={requestClose}
            >
              <X size={16} />
            </Button>
          )}
          <DialogBody
            onFocusCapture={(event) => {
              lastField.current = event.target;
            }}
            className={cn(
              "grid-cols-1 auto-rows-max content-start py-1 mobile:[&_input]:min-h-10",
              git && "gap-3",
              split &&
                "grid-cols-[minmax(0,1fr)_min(42%,21rem)] grid-rows-1 gap-4 overflow-clip",
              mobileStart &&
                "gap-2.5 [&_label]:gap-1 [&_[data-slot=select-trigger]]:text-sm",
            )}
          >
            {git ? (
              <>
                <div
                  className={
                    split
                      ? cn(
                          "-m-1 flex min-h-0 min-w-0 flex-col gap-3 p-1",
                          dialogScrollClass,
                        )
                      : "grid min-w-0 grid-cols-1 gap-2.5"
                  }
                >
                  <label className="grid min-w-0 grid-cols-1 gap-2 text-sm font-medium text-foreground [&_[data-slot=select-trigger]]:w-full">
                    {t("CLI or team")}
                    <Select
                      value={choice}
                      onValueChange={setChoice}
                      disabled={busy || !!creationId || noChoices}
                    >
                      <SelectTrigger data-iori-field="worktree-launcher">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>CLI</SelectLabel>
                          {launchableClis.map((cli) => (
                            <SelectItem
                              key={cli.id}
                              value={`cli:${cli.id}`}
                              data-iori-launch-choice={`cli:${cli.id}`}
                            >
                              {cli.name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                        {teams && teams.teams.length > 0 && (
                          <SelectGroup>
                            <SelectLabel>{t("Teams")}</SelectLabel>
                            {teams.teams.map(({ saved: team }) => (
                              <SelectItem
                                key={team.id}
                                value={`team:${team.id}`}
                                data-iori-launch-choice={`team:${team.id}`}
                                disabled={!team.parent.cli}
                              >
                                {team.name} ·{" "}
                                {team.parent.cli
                                  ? (clis?.clis.find(
                                      (cli) => cli.id === team.parent.cli,
                                    )?.name ?? team.parent.cli)
                                  : t("Choose an orchestrator CLI")}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        )}
                      </SelectContent>
                    </Select>
                  </label>
                  {noChoices && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span>
                        {t("No CLIs or teams are available to select.")}
                      </span>
                      <Button variant="outline" onClick={onAddCli}>
                        {t("AI Agents/Teams")}
                      </Button>
                    </div>
                  )}
                  <label
                    className={cn(
                      "flex flex-col gap-2 text-sm font-medium text-foreground",
                      split && "min-h-0 flex-1",
                    )}
                  >
                    {t("First instruction (optional)")}
                    <Textarea
                      ref={instructionInput}
                      rows={3}
                      className={cn(
                        "resize-none overflow-y-auto",
                        split
                          ? "field-sizing-fixed min-h-[calc(1lh+1.125rem)] flex-1"
                          : "min-h-[calc(3lh+1.125rem)] max-h-[calc(6lh+1.125rem)]",
                      )}
                      data-iori-field="worktree-instruction"
                      value={instruction}
                      onChange={(event) => setInstruction(event.target.value)}
                      disabled={busy || !!creationId}
                    />
                  </label>
                </div>
                <div
                  className={cn(
                    "grid min-w-0 grid-cols-1 auto-rows-max gap-2.5",
                    split && "gap-4 border-l border-border pr-1 pl-4",
                    split && dialogScrollClass,
                  )}
                >
                  {!createdPath && (
                    <h3
                      className={cn(
                        "text-sm font-semibold text-foreground",
                        !split && "border-t border-border pt-3",
                      )}
                    >
                      {t("New worktree")}
                    </h3>
                  )}
                  <label className="grid gap-2 text-sm font-medium text-foreground">
                    {t("Name (optional)")}
                    <Input
                      ref={nameInput}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.ctrlKey &&
                          !event.metaKey &&
                          !event.defaultPrevented &&
                          !event.nativeEvent.isComposing &&
                          event.nativeEvent.keyCode !== 229 &&
                          canCreate &&
                          !creationId &&
                          !createdPath
                        ) {
                          event.preventDefault();
                          void start(false);
                        }
                      }}
                      data-iori-field="worktree-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      disabled={busy || !!creationId || !!createdPath}
                    />
                  </label>
                  {worktreeName && worktreeName !== name && (
                    <p
                      className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground wrap-anywhere"
                      aria-live="polite"
                    >
                      <GitBranch className="size-3.5 shrink-0" />
                      {t("Worktree")} <code>{worktreeName}</code>
                    </p>
                  )}
                  <label className="grid min-w-0 grid-cols-1 gap-2 text-sm font-medium text-foreground [&_[data-slot=select-trigger]]:w-full">
                    {t("Base branch")}
                    <Select
                      value={base}
                      onValueChange={setBase}
                      disabled={busy || !!creationId || !!createdPath}
                    >
                      <SelectTrigger data-iori-field="worktree-base">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {options?.branches.map((branch) => (
                          <SelectItem
                            key={branch}
                            value={branch}
                            data-iori-base-branch={branch}
                          >
                            {branch}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </label>
                  <label className="grid gap-2 text-sm font-medium text-foreground">
                    {t("Command to run after creating a worktree")}
                    <Input
                      data-iori-field="worktree-setup-command"
                      value={setupCommand}
                      onChange={(event) =>
                        setEditedCommand(
                          event.target.value === savedCommand
                            ? undefined
                            : event.target.value,
                        )
                      }
                      disabled={
                        loading || busy || !!creationId || !!createdPath
                      }
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                    />
                    {!createdPath && (
                      <span className="text-xs font-normal text-muted-foreground">
                        {t(
                          "This command is saved in workspace settings when you create the worktree.",
                        )}
                      </span>
                    )}
                  </label>
                </div>
              </>
            ) : loading && !clis ? (
              <LauncherLoading
                label={t("Loading")}
                className="m-0 text-xs text-muted-foreground"
              />
            ) : (
              clis && (
                <CliLauncher
                  className="w-full"
                  hostKey={host.publicKey}
                  preloadedTeams={rawTeams}
                  t={t}
                  clis={pickerClis(clis.clis)}
                  shells={terminals?.shells ?? []}
                  defaultShellId={terminals?.defaultShell}
                  status={terminalStatus}
                  onRetry={() => setReload((v) => v + 1)}
                  pending={pressed}
                  onCli={(cli) =>
                    void start(true, `cli:${cli.id}`, `cli:${cli.id}`)
                  }
                  onTeam={(team) =>
                    void start(true, `team:${team.id}`, `team:${team.id}`)
                  }
                  onShell={(shell) =>
                    void start(true, `shell:${shell.id}`, `shell:${shell.id}`)
                  }
                  onAddCli={onAddCli}
                  onOpenTeams={onOpenTeams}
                />
              )
            )}
          </DialogBody>
          {alert && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-failed-border bg-status-failed-bg/35 px-3 py-2 text-xs text-status-failed-text wrap-anywhere"
            >
              <span>{t(alert)}</span>
              {error === "Could not load choices. Retry." && (
                <Button
                  variant="outline"
                  onClick={() => setReload((v) => v + 1)}
                >
                  {t("Retry")}
                </Button>
              )}
            </div>
          )}
          {creationId && pressed !== "create" && (
            <p className="m-0 text-xs text-muted-foreground">
              {t(
                "Checking the result starts the selected CLI or team if the worktree was created.",
              )}
            </p>
          )}
          {git && (
            <DialogFooter className="shrink-0 flex-wrap short-landscape:flex-row short-landscape:justify-end mobile:[&_button]:text-sm">
              {!mobileStart && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={requestClose}
                >
                  {t(creationId || createdPath ? "Close" : "Cancel")}
                </Button>
              )}
              {creationId && pressed !== "create" ? (
                <Button
                  data-iori-action="worktree-create-check"
                  pending={pressed === "check"}
                  onClick={() => void check()}
                >
                  {t("Check creation result")}
                </Button>
              ) : (
                <>
                  {!createdPath && (
                    <div className="grid min-w-0 grid-cols-1 gap-2 border-t border-border pt-3 md:max-w-xs md:flex-1 md:border-0 md:pt-0 short-landscape:max-w-xs short-landscape:flex-1 short-landscape:border-0 short-landscape:pt-0">
                      <Button
                        variant="outline"
                        className="h-auto min-h-7 whitespace-normal"
                        data-iori-action="worktree-create-here"
                        aria-describedby={destinationId}
                        disabled={
                          loading || busy || noChoices || !choice || !options
                        }
                        pending={pressed === "here"}
                        onClick={() => void start(true)}
                      >
                        {t("Here (without a worktree)")}
                      </Button>
                      <div
                        id={destinationId}
                        role="note"
                        className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 gap-y-1 text-xs"
                      >
                        <GitBranch
                          className="size-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <div title={mainLocation}>
                          <MiddleEllipsis
                            text={mainLocation}
                            className="block overflow-hidden font-medium whitespace-nowrap"
                          />
                        </div>
                        <div
                          className="col-start-2 font-mono text-muted-foreground"
                          title={mainPath}
                        >
                          <MiddleEllipsis
                            text={mainPath}
                            className="block overflow-hidden whitespace-nowrap"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                  <Button
                    data-iori-action="worktree-create"
                    disabled={!canCreate}
                    pending={pressed === "create"}
                    onClick={() => void start(false)}
                  >
                    {t(createdPath ? "Start" : "Create worktree")}
                  </Button>
                </>
              )}
            </DialogFooter>
          )}
        </CreatorContent>
      </Dialog>
      <Dialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            lastField.current?.focus({ preventScroll: true });
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("Discard changes?")}</DialogTitle>
            <DialogDescription>
              {t("Your input will not be saved.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDiscard(false)}>
              {t("Keep editing")}
            </Button>
            <Button variant="destructive" onClick={close}>
              {t("worktree.discard")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function CreatorContent({
  git,
  ...props
}: Omit<ComponentProps<typeof DialogContent>, "frame"> & { git: boolean }) {
  return git ? (
    <DialogContent {...props} frame="work-wide" />
  ) : (
    <DialogContent {...props} frame="work" />
  );
}
