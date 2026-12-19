import { useCallback, useEffect, useRef, useState } from "react";
import { Play, Plus, Trash2 } from "lucide-react";
import type {
  WorkspaceCommand,
  WorkspaceCommandsSettings as Settings,
} from "@iori/protocol";
import { connection } from "./connection.ts";
import { samePath } from "./host-path.ts";
import { randomUuid } from "./random-uuid.ts";
import { SavedText, withCode } from "./GitSettings.tsx";
import { AsyncState } from "./components/AsyncState.tsx";
import {
  LoadRecovery,
  SectionSave,
  SettingsSection,
} from "./components/page-layout.tsx";
import { Button } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import type { RegisterSettingsEditor } from "./settings-save.ts";
import {
  saveFailureMessage,
  useSaveableSettingsEditor,
} from "./settings/shared.tsx";

type Props = {
  hostKey: string;
  path: string;
  t: (key: string) => string;
  registerEditor?: RegisterSettingsEditor;
};

function commandsEqual(
  a: readonly WorkspaceCommand[],
  b: readonly WorkspaceCommand[],
) {
  return (
    a.length === b.length &&
    a.every(
      (item, index) =>
        item.id === b[index]!.id &&
        item.name === b[index]!.name &&
        item.command === b[index]!.command,
    )
  );
}

function RunCommandsSection({
  hostKey,
  path,
  commands: initial,
  registerEditor,
  t,
}: {
  hostKey: string;
  path: string;
  commands: WorkspaceCommand[];
  registerEditor?: RegisterSettingsEditor;
  t: Props["t"];
}) {
  const [commands, setCommands] = useState<WorkspaceCommand[]>(initial);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const draft = useRef(initial);
  const baseline = useRef(initial);

  useEffect(() => {
    if (commandsEqual(draft.current, baseline.current)) {
      draft.current = initial;
      setCommands(initial);
    }
    baseline.current = initial;
  }, [initial]);

  const dirty = !commandsEqual(commands, baseline.current);

  const updateCommands = (next: WorkspaceCommand[]) => {
    draft.current = next;
    setCommands(next);
    setSaved(false);
    setError("");
  };

  const discard = () => {
    draft.current = baseline.current;
    setCommands(baseline.current);
    setSaved(false);
    setError("");
  };

  const save = async (): Promise<boolean> => {
    if (busy) return false;
    const rawSubmitted = draft.current;
    const hasInvalid = rawSubmitted.some(
      (item) => !item.name.trim() || !item.command.trim(),
    );
    if (hasInvalid) {
      setError("Enter both a name and command for each row.");
      return false;
    }
    const submitted = rawSubmitted.map((item) => ({
      id: item.id,
      name: item.name.trim(),
      command: item.command.trim(),
    }));
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const response = await connection.requestHost(
        hostKey,
        "workspace.commands.set",
        { path, commands: submitted },
      );
      if (!response?.ok) throw new Error();
      const result = response.result.commands;
      baseline.current = result;
      if (commandsEqual(draft.current, rawSubmitted)) {
        draft.current = result;
        setCommands(result);
        setSaved(true);
      }
      return true;
    } catch {
      setError(saveFailureMessage());
      return false;
    } finally {
      setBusy(false);
    }
  };

  useSaveableSettingsEditor(
    dirty,
    () => !commandsEqual(draft.current, baseline.current),
    registerEditor,
    discard,
    save,
  );

  const showRowInvalid =
    error === "Enter both a name and command for each row.";

  return (
    <SettingsSection
      title={t("Run commands")}
      description={withCode(
        t(
          "You can use IORI_PORT (the first port of the assigned 10-port range), IORI_ROOT_PATH, and IORI_WORKTREE_PATH. The IORI_PORT range is also passed automatically to CLIs started in this workspace.",
        ),
        ["IORI_PORT", "IORI_ROOT_PATH", "IORI_WORKTREE_PATH"],
      )}
      onSave={() => {
        if (dirty || Boolean(error)) void save();
      }}
    >
      {commands.length === 0 ? (
        <p
          className="m-0 text-xs leading-relaxed text-muted-foreground"
          data-iori-state="workspace-commands-empty"
        >
          {t(
            dirty
              ? "Saving will delete all run commands."
              : "No run commands registered yet.",
          )}
        </p>
      ) : (
        <div
          className="section-rows @container/commands"
          data-iori-list="workspace-commands"
        >
          {commands.map((item) => (
            <div
              key={item.id}
              data-iori-command-row={item.id}
              className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @lg/commands:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)_auto]"
            >
              <Input
                value={item.name}
                placeholder={t("Name")}
                aria-label={t("Command name")}
                aria-invalid={showRowInvalid && !item.name.trim()}
                data-iori-field="workspace-command-name"
                onChange={(event) => {
                  const name = event.target.value;
                  updateCommands(
                    draft.current.map((entry) =>
                      entry.id === item.id ? { ...entry, name } : entry,
                    ),
                  );
                }}
              />
              <Input
                value={item.command}
                placeholder={t("Command")}
                aria-label={t("Command")}
                aria-invalid={showRowInvalid && !item.command.trim()}
                className="font-mono [font-variant-ligatures:none] @max-lg/commands:col-span-full"
                data-iori-field="workspace-command-value"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                onChange={(event) => {
                  const command = event.target.value;
                  updateCommands(
                    draft.current.map((entry) =>
                      entry.id === item.id ? { ...entry, command } : entry,
                    ),
                  );
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="justify-self-end text-muted-foreground hover:text-destructive mobile:size-10 @max-lg/commands:col-start-2 @max-lg/commands:row-start-1"
                aria-label={t("Delete command")}
                title={t("Delete command")}
                data-iori-action="workspace-command-remove"
                onClick={() =>
                  updateCommands(
                    draft.current.filter((entry) => entry.id !== item.id),
                  )
                }
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-iori-action="workspace-command-add"
          onClick={() =>
            updateCommands([
              ...draft.current,
              { id: randomUuid(), name: "", command: "" },
            ])
          }
        >
          <Plus className="size-3.5" aria-hidden="true" />
          {t("Add command")}
        </Button>
      </div>
      <SectionSave
        t={t}
        busy={busy}
        dirty={dirty}
        action="save-workspace-commands"
        discardAction="discard-workspace-commands"
        onDiscard={discard}
        onSave={() => void save()}
        error={Boolean(error)}
        state="workspace-commands-saved"
        message={error ? t(error) : saved ? t("Settings saved") : undefined}
      />
    </SettingsSection>
  );
}

export function WorkspaceCommandsSettings({
  hostKey,
  path,
  t,
  registerEditor,
}: Props) {
  const [settings, setSettings] = useState<Settings>();
  const [failed, setFailed] = useState(false);
  const reading = useRef(0);

  const load = useCallback(async () => {
    const revision = ++reading.current;
    try {
      const response = await connection.requestHost(
        hostKey,
        "workspace.commands.get",
        { path },
      );
      if (revision !== reading.current) return;
      if (!response?.ok) throw new Error();
      setSettings(response.result);
      setFailed(false);
    } catch {
      if (revision === reading.current) setFailed(true);
    }
  }, [hostKey, path]);

  useEffect(() => {
    void load();
    const stop = connection.subscribeHostEvents((host, event) => {
      if (host !== hostKey) return;
      if (
        event.type === "workspace.commands.changed" &&
        samePath(event.workspacePath, path)
      ) {
        setSettings(event.settings);
        setFailed(false);
      } else if (
        event.type === "forge.settings.changed" ||
        event.type === "folders.changed"
      ) {
        void load();
      }
    });
    return () => {
      stop();
    };
  }, [hostKey, path, load]);

  const mode = failed && !settings ? "error" : !settings ? "loading" : "ready";

  return (
    <div
      className="flex min-w-0 flex-col gap-4 [&>.layout-section+.layout-section]:mt-0 [&>.layout-section]:border-b [&>.layout-section]:border-border [&_.section-save>div:first-child:not(:empty)]:basis-36 [&_.section-save>div:last-child]:ml-auto"
      data-iori-view="workspace-commands-settings"
      data-iori-workspace-path={path}
    >
      <AsyncState
        mode={mode}
        t={t}
        compact
        skeletonRows={3}
        emptyIcon={<Play className="size-4" aria-hidden="true" />}
        emptyTitle=""
        errorTitle={t("Could not load settings. Retry.")}
        retryLabel={t("Retry")}
        onRetry={() => void load()}
      >
        {failed && settings && (
          <LoadRecovery
            message={t("Could not load settings. Retry.")}
            retryLabel={t("Retry")}
            onRetry={() => void load()}
          />
        )}
        {settings && (
          <>
            {settings.isGit && (
              <p className="m-0 text-xs leading-relaxed text-muted-foreground">
                {t(
                  "All worktrees in this workspace share these command settings.",
                )}
              </p>
            )}
            <RunCommandsSection
              hostKey={hostKey}
              path={path}
              commands={settings.commands}
              registerEditor={registerEditor}
              t={t}
            />
            {settings.isGit && (
              <>
                <SavedText
                  value={settings.setupCommand}
                  field="repository-setup-command"
                  registerEditor={registerEditor}
                  label="Command to run after creating a worktree"
                  t={t}
                  onSave={async (setupCommand) => {
                    const response = await connection.requestHost(
                      hostKey,
                      "workspace.commands.set",
                      { path, setupCommand },
                    );
                    if (!response?.ok) throw new Error();
                    return response.result.setupCommand;
                  }}
                />
                <SavedText
                  value={settings.removeCommand}
                  field="workspace-remove-command"
                  registerEditor={registerEditor}
                  label="Command to run before deleting a worktree"
                  description={t(
                    "Leave this field empty to skip the command. Otherwise it runs in the worktree after its CLIs and Terminals stop. If it fails, the worktree is not deleted. You can also skip it when confirming deletion.",
                  )}
                  t={t}
                  onSave={async (removeCommand) => {
                    const response = await connection.requestHost(
                      hostKey,
                      "workspace.commands.set",
                      { path, removeCommand },
                    );
                    if (!response?.ok) throw new Error();
                    return response.result.removeCommand;
                  }}
                />
              </>
            )}
          </>
        )}
      </AsyncState>
    </div>
  );
}
