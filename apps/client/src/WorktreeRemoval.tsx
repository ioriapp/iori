import { useEffect, useRef, useState } from "react";
import type {
  WorktreeRemovalItem,
  WorktreeRemovalPreview,
  WorktreeRemovalWorking,
} from "@iori/protocol";
import { CircleAlert, TriangleAlert } from "lucide-react";
import { cn } from "cn";
import { connection } from "./connection.ts";
import { Button } from "./components/ui/button.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogBody,
} from "./components/ui/dialog.tsx";
import { NoticeOriginal } from "./components/flow/Toast.tsx";
import {
  removalTree,
  removalReason,
  sharesBranchName,
  worktreeRemovalFlow,
  type RemovalFailure,
  type RemovalTarget,
} from "./worktree-removal-flow.ts";
import { FieldRow, SettingsSection } from "./components/page-layout.tsx";
import { basename, worktreeLabel } from "./workspace-panel.tsx";

const workStates: Record<WorktreeRemovalWorking["state"], string> = {
  running: "Running",
  approval: "Approval",
  question: "Question",
};

function countText(t: (key: string) => string, key: string, count: number) {
  return t(key).replace("{count}", String(count));
}

function changePaths(
  { paths, morePaths }: WorktreeRemovalItem["changes"],
  worktree?: string,
) {
  if (!paths?.length) return null;
  return (
    <span
      data-iori-removal-paths={worktree}
      className="font-mono [overflow-wrap:anywhere]"
    >
      {paths.join(", ")}
      {morePaths ? ` +${morePaths}` : ""}
    </span>
  );
}

function cleanupWarnings(root: WorktreeRemovalItem) {
  const tree = removalTree([root]);
  const changed = tree.filter((item) => item.changes.files > 0);
  const commits = tree.filter(
    (item) =>
      (item.detachedCommits ?? 0) > 0 ||
      (item !== root && item.branch && !item.merged && !item.deleteBranch),
  );
  const working = root.working ?? [];
  if (changed.length || commits.length || working.length)
    return { changed, commits, working };
}

function initialSelection(
  previews: WorktreeRemovalPreview[],
  multiple: boolean,
) {
  return previews.flatMap((entry) =>
    entry.items
      .filter((item) => !multiple || !cleanupWarnings(item))
      .map((item) => item.path),
  );
}

function Name({
  children,
  ...rest
}: {
  children: string;
  "data-iori-removal-name"?: string;
}) {
  return (
    <span
      className="block min-w-0 [overflow-wrap:anywhere]"
      title={children}
      {...rest}
    >
      {children}
    </span>
  );
}

function heading(title: string, warning = false) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
      {warning && (
        <TriangleAlert
          className="size-3.5 shrink-0 text-destructive"
          aria-hidden="true"
        />
      )}
      {title}
    </span>
  );
}

type Props = RemovalTarget & {
  t: (key: string) => string;
  onClose: () => void;
  onRemoved: (paths: string[]) => void;
  onStarted: (paths: string[]) => void;
};
export function WorktreeRemoval({
  host,
  path,
  cleanup,
  label,
  t,
  onClose,
  onRemoved,
  onStarted,
  failures,
  initialPreviews,
  initialBranchPaths,
}: Props) {
  const [previews, setPreviews] = useState<WorktreeRemovalPreview[]>([]);
  const preview = previews[0];
  const items = previews.flatMap((item) => item.items);
  const removeCommandItems = removalTree(items).filter((item) =>
    Boolean(item.removeCommand?.trim()),
  );
  const multiple =
    cleanup ||
    Boolean(failures && failures.length > 1) ||
    Boolean(
      initialPreviews &&
      initialPreviews.flatMap((entry) => entry.items).length > 1,
    );
  const cancel = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [branchPaths, setBranchPaths] = useState<string[]>([]);
  const [runRemoveCommand, setRunRemoveCommand] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [failedPreviews, setFailedPreviews] = useState<
    { failure: RemovalFailure; message: string }[]
  >([]);

  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setRunRemoveCommand(true);
    if (initialPreviews) {
      setPreviews(initialPreviews);
      setSelected(
        initialPreviews.flatMap((entry) =>
          entry.items.map((item) => item.path),
        ),
      );
      setBranchPaths(initialBranchPaths ?? []);
      setError("");
      setLoading(false);
      return () => {
        current = false;
      };
    }
    const reads =
      failures && multiple
        ? failures.map((failure) =>
            connection.requestHost(host.publicKey, "worktrees.preview", {
              path: failure.path,
            }),
          )
        : [
            cleanup
              ? connection.requestHost(host.publicKey, "worktrees.cleanup", {
                  path,
                  includeAll: true,
                })
              : connection.requestHost(host.publicKey, "worktrees.preview", {
                  path,
                }),
          ];
    void Promise.allSettled(reads).then((responses) => {
      if (!current) return;
      const loaded = responses.flatMap((response) =>
        response.status === "fulfilled" && response.value?.ok
          ? [response.value.result]
          : [],
      );
      const readError = (response: (typeof responses)[number]) =>
        response.status === "rejected" ||
        !response.value ||
        !connection.getSnapshot().connectedHosts.includes(host.publicKey)
          ? "Could not connect to the Host. Check the connection, then try again."
          : "Could not load worktrees. Check Git and retry.";
      setFailedPreviews(
        failures && multiple
          ? failures.flatMap((failure, index) => {
              const response = responses[index];
              return response.status === "fulfilled" && response.value?.ok
                ? []
                : [{ failure, message: readError(response) }];
            })
          : [],
      );
      setPreviews(loaded);
      setSelected(initialSelection(loaded, multiple));
      setBranchPaths([]);
      setError(
        loaded.length || (failures && multiple) ? "" : readError(responses[0]),
      );
      setLoading(false);
    });
    return () => {
      current = false;
    };
  }, [
    host.publicKey,
    path,
    cleanup,
    failures,
    multiple,
    reload,
    initialPreviews,
    initialBranchPaths,
  ]);
  const remove = () => {
    if (!preview) return;
    const paths = removalTree(
      items.filter((item) => selected.includes(item.path)),
    ).map((item) => item.path);
    onStarted(paths);
    void worktreeRemovalFlow.remove({
      target: { host, path, cleanup, label },
      previews,
      paths: selected,
      branchPaths: lost
        .filter((item) => branchPaths.includes(item.path))
        .map((item) => item.path),
      skipRemoveCommand:
        removeCommandItems.length > 0 ? !runRemoveCommand : undefined,
      t,
      onRemoved,
    });
    onClose();
  };
  const selectedRoots = items.filter((item) => selected.includes(item.path));
  const tree = [
    ...new Map(
      removalTree(selectedRoots).map((item) => [item.path, item]),
    ).values(),
  ];
  const name = (item: WorktreeRemovalItem) =>
    worktreeLabel(item.branch, item.path, path);
  const fileCount = (count: number) =>
    countText(t, count === 1 ? "1 file" : "{count} files", count);
  const commitCount = (count: number) =>
    countText(t, count === 1 ? "1 commit" : "{count} commits", count);
  const commitReason = (item: WorktreeRemovalItem) => {
    if (item.detachedCommits)
      return `${t("Commits not on any branch:")} ${commitCount(item.detachedCommits)}`;
    if (item.commits === undefined) return t("Unmerged branch");
    return `${t("Unmerged commits:")} ${commitCount(item.commits)}`;
  };
  const candidateReasons = (root: WorktreeRemovalItem) => {
    const warnings = cleanupWarnings(root);
    if (!warnings) return null;
    return (
      <span className="col-start-2 flex min-w-0 flex-col text-xs leading-relaxed font-normal text-muted-foreground [overflow-wrap:anywhere]">
        {warnings.changed.map((item) => (
          <span key={item.path}>
            {item !== root && `${name(item)} · `}
            {t("Uncommitted changes:")} {fileCount(item.changes.files)}
            {item.changes.paths?.length ? " · " : ""}
            {changePaths(item.changes)}
          </span>
        ))}
        {warnings.commits.map((item) => (
          <span key={item.path}>
            {item !== root && `${name(item)} · `}
            {commitReason(item)}
          </span>
        ))}
        {warnings.working.map((work) => (
          <span key={work.id}>
            {work.name} · {t(workStates[work.state])}
          </span>
        ))}
      </span>
    );
  };
  const changed = tree.filter((item) => item.changes.files > 0);
  const changedFiles = changed.reduce(
    (total, item) => total + item.changes.files,
    0,
  );
  const detached = tree.filter(
    (item) => (item.detachedCommits ?? 0) > 0 && !item.rebasingBranch,
  );
  const rebasing = tree.filter(
    (item) => (item.detachedCommits ?? 0) > 0 && item.rebasingBranch,
  );
  const lost = tree.filter(
    (item) => item.branch && !item.deleteBranch && (item.commits ?? 0) > 0,
  );
  const target = lost.find((item) => item.target)?.target;
  const working = [
    ...new Map(
      previews
        .flatMap((entry) => {
          const roots = entry.items.filter((item) =>
            selectedRoots.includes(item),
          );
          if (!roots.length) return [];
          return entry.items.every((item) => item.working === undefined)
            ? (entry.working ?? [])
            : roots.flatMap((item) => item.working ?? []);
        })
        .map((item) => [item.id, item]),
    ).values(),
  ];
  const root = preview?.items[0];
  const count = failures ? tree.length : selectedRoots.length;
  // With nothing to decide, the confirmation keeps only the line that names the
  // worktree: no empty body.
  const activeRemoveCommandItems = (
    multiple && selected.length > 0 ? tree : removalTree(items)
  ).filter((item) => Boolean(item.removeCommand?.trim()));
  const body =
    loading ||
    Boolean(initialPreviews) ||
    Boolean(error) ||
    Boolean(failures?.some((failure) => !failure.removeCommandFailed)) ||
    previews.some((item) => item.fetchFailed) ||
    items.length === 0 ||
    removeCommandItems.length > 0 ||
    (multiple
      ? items.length > 0
      : changed.length > 0 ||
        detached.length > 0 ||
        rebasing.length > 0 ||
        working.length > 0 ||
        lost.length > 0);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="dialog-top max-h-[calc(100dvh-1.5rem)] w-[min(35rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-border bg-popover shadow-md sm:max-w-[35rem] [&>*]:min-w-0 [&_[data-slot=dialog-body]]:flex-[0_1_auto] [&_[data-slot=dialog-description]]:[overflow-wrap:anywhere] [&_[data-slot=dialog-footer]]:flex-none [&_[data-slot=dialog-header]]:min-w-0 [&_[data-slot=dialog-header]]:flex-none [&_[data-slot=dialog-header]]:pr-7"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          requestAnimationFrame(() =>
            document
              .querySelector<HTMLTextAreaElement>(
                '.workspace-content:not([hidden]) [data-iori-view="terminal"][data-iori-displayed="true"] .xterm-helper-textarea',
              )
              ?.focus({ preventScroll: true }),
          );
        }}
        data-iori-view="worktree-removal"
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>
            {t(
              cleanup
                ? failures
                  ? failures.length === 1
                    ? "Retry deleting the worktree that could not be deleted?"
                    : "Retry deleting the worktrees that could not be deleted?"
                  : "Delete merged worktrees?"
                : multiple
                  ? "Delete worktrees?"
                  : "Delete worktree?",
            )}
          </DialogTitle>
          {multiple ? (
            !loading &&
            items.length > 0 && (
              <DialogDescription className="text-popover-foreground">
                {count === 0
                  ? t("Select worktrees to delete.")
                  : countText(
                      t,
                      count === 1
                        ? "1 worktree will be deleted."
                        : "{count} worktrees will be deleted.",
                      count,
                    )}
              </DialogDescription>
            )
          ) : (
            <DialogDescription className="text-popover-foreground">
              {t("{name} will be deleted.").replace(
                "{name}",
                () =>
                  label ??
                  (root ? name(root) : worktreeLabel(undefined, path, path)),
              )}
            </DialogDescription>
          )}
        </DialogHeader>
        {body && (
          // Only the body scrolls when it overflows; the title and buttons
          // stay in place.
          <DialogBody className="grid-cols-1 [overflow-wrap:anywhere]">
            {initialPreviews && (
              <p className="m-0 text-sm text-foreground" role="alert">
                {t(
                  "What will be deleted has changed. Review the changes again.",
                )}
              </p>
            )}
            {failures &&
              !multiple &&
              failures
                .filter((failure) => !failure.removeCommandFailed)
                .map((failure) => (
                  <PreviousFailure key={failure.path} failure={failure} t={t} />
                ))}
            {previews.some((entry) => entry.fetchFailed) && (
              <p
                className="m-0 text-xs leading-relaxed text-muted-foreground"
                role="status"
                data-iori-fetch-warning="true"
              >
                {t(
                  "Fetch failed. Merged worktrees are checked against local references, which may be out of date.",
                )}
              </p>
            )}
            {loading ? (
              <p
                className={cn(
                  "m-0 text-sm text-muted-foreground",
                  multiple ? "desktop:min-h-24" : "desktop:min-h-8",
                )}
              >
                {t(
                  cleanup && !failures
                    ? "Fetching and checking worktrees…"
                    : "Loading",
                )}
              </p>
            ) : items.length === 0 && !error && failedPreviews.length === 0 ? (
              <p className="m-0 text-sm text-muted-foreground">
                {t("No merged worktrees to delete.")}
              </p>
            ) : multiple ? (
              <div className="flex min-w-0 flex-col divide-y divide-border-subtle border-y border-border">
                {items.map((item) => (
                  <div
                    key={item.path}
                    className="grid min-w-0 grid-cols-1 gap-1 py-2.5"
                  >
                    <label
                      className="grid min-w-0 cursor-default grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 text-sm font-medium text-foreground [@media(pointer:coarse)]:min-h-11"
                      data-iori-removal-candidate={item.path}
                    >
                      <Checkbox
                        checked={selected.includes(item.path)}
                        disabled={selectedRoots.some(
                          (parent) =>
                            parent.path !== item.path &&
                            removalTree(parent.worktrees).some(
                              (child) => child.path === item.path,
                            ),
                        )}
                        data-iori-removal-select={item.path}
                        onCheckedChange={(checked) =>
                          setSelected((current) =>
                            checked
                              ? [
                                  ...new Set([
                                    ...current,
                                    ...items
                                      .filter((candidate) =>
                                        removalTree([item]).some(
                                          (child) =>
                                            child.path === candidate.path,
                                        ),
                                      )
                                      .map((candidate) => candidate.path),
                                  ]),
                                ]
                              : current.filter((path) => path !== item.path),
                          )
                        }
                      />
                      <Name data-iori-removal-name={item.path}>
                        {name(item)}
                      </Name>
                      {candidateReasons(item)}
                    </label>
                    {failures
                      ?.filter(
                        (failure) =>
                          failure.path === item.path &&
                          !failure.removeCommandFailed,
                      )
                      .map((failure) => (
                        <PreviousFailure
                          key={failure.path}
                          failure={failure}
                          t={t}
                        />
                      ))}
                  </div>
                ))}
              </div>
            ) : null}
            {!loading && failedPreviews.length > 0 && (
              <div className="flex min-w-0 flex-col gap-3 border-y border-border py-3">
                <div className="flex min-w-0 flex-col divide-y divide-border-subtle">
                  {failedPreviews.map(({ failure, message }) => (
                    <div
                      key={failure.path}
                      className="grid min-w-0 grid-cols-1 gap-1 py-2 first:pt-0 last:pb-0"
                    >
                      <Name>
                        {worktreeLabel(undefined, failure.path, path)}
                      </Name>
                      <PreviousFailure failure={failure} t={t} />
                      <p
                        className="m-0 text-xs leading-relaxed text-status-failed-text"
                        role="alert"
                      >
                        {t(message)}
                      </p>
                    </div>
                  ))}
                </div>
                <div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setReload((value) => value + 1)}
                  >
                    {t("Retry")}
                  </Button>
                </div>
              </div>
            )}
            {!loading && (
              <>
                {changed.length > 0 && (
                  <SettingsSection
                    data-iori-removal-changes={changed
                      .map((item) => item.path)
                      .join(",")}
                    title={heading(t("Uncommitted changes will be lost"), true)}
                  >
                    <div className="section-rows">
                      {changed.map((item) => {
                        const files = (
                          <span data-iori-removal-files={item.changes.files}>
                            {fileCount(item.changes.files)}
                          </span>
                        );
                        const paths = changePaths(item.changes, item.path);
                        return (
                          <FieldRow
                            key={item.path}
                            label={<Name>{name(item)}</Name>}
                            description={
                              paths && (
                                <>
                                  {files}
                                  {" · "}
                                  {paths}
                                </>
                              )
                            }
                            data-iori-removal-changed={item.path}
                          >
                            {!paths && files}
                          </FieldRow>
                        );
                      })}
                    </div>
                  </SettingsSection>
                )}
                {detached.length > 0 && (
                  <SettingsSection
                    data-iori-removal-detached={detached
                      .map((item) => item.path)
                      .join(",")}
                    title={heading(
                      t("Commits not on any branch will be lost"),
                      true,
                    )}
                  >
                    <div className="section-rows">
                      {detached.map((item) => (
                        <FieldRow
                          key={item.path}
                          label={<Name>{name(item)}</Name>}
                        >
                          <span>{commitCount(item.detachedCommits!)}</span>
                        </FieldRow>
                      ))}
                    </div>
                  </SettingsSection>
                )}
                {rebasing.length > 0 && (
                  <SettingsSection
                    data-iori-removal-rebasing={rebasing
                      .map((item) => item.path)
                      .join(",")}
                    title={heading(
                      t("Commits made by a rebase in progress will be lost"),
                      true,
                    )}
                  >
                    <div className="section-rows">
                      {rebasing.map((item) => (
                        <FieldRow
                          key={item.path}
                          label={<Name>{name(item)}</Name>}
                          description={t(
                            "Original commits stay on {branch}",
                          ).replace("{branch}", () => item.rebasingBranch!)}
                        >
                          <span>{commitCount(item.detachedCommits!)}</span>
                        </FieldRow>
                      ))}
                    </div>
                  </SettingsSection>
                )}
                {lost.length > 0 && (
                  <SettingsSection
                    data-iori-removal-branches={lost
                      .map((item) => item.branch!)
                      .join(",")}
                    title={heading(
                      t("Branches with commits not in {target}").replace(
                        "{target}",
                        () => target ?? "",
                      ),
                    )}
                  >
                    <div className="section-rows">
                      {lost.map((item) => {
                        const branch = item.branch!;
                        const branchLabel = sharesBranchName(item, lost)
                          ? `${branch} · ${basename(item.path)}`
                          : branch;
                        const checked = branchPaths.includes(item.path);
                        const commits = item.commits ?? 0;
                        return (
                          <div
                            key={item.path}
                            className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3.5"
                            data-iori-removal-branch={branch}
                          >
                            <div className="min-w-0 max-w-full flex-1 text-sm font-medium text-foreground mobile:basis-full">
                              <Name>{branchLabel}</Name>
                              {/* Marking the branch replaces the count with
                                  what disappears, in the body's own color. */}
                              <p
                                className={cn(
                                  "mt-0.5 mb-0 text-xs leading-relaxed font-normal",
                                  checked
                                    ? "text-popover-foreground"
                                    : "text-muted-foreground",
                                )}
                                data-iori-removal-branch-loss={
                                  checked ? "true" : undefined
                                }
                              >
                                {checked
                                  ? countText(
                                      t,
                                      commits === 1
                                        ? "1 commit will be lost."
                                        : "{count} commits will be lost.",
                                      commits,
                                    )
                                  : commitCount(commits)}
                              </p>
                            </div>
                            <label className="ml-auto flex shrink-0 cursor-default items-center gap-2 text-xs font-normal text-foreground [@media(pointer:coarse)]:min-h-11">
                              <Checkbox
                                checked={checked}
                                aria-label={
                                  branchLabel === branch
                                    ? undefined
                                    : `${t("Also delete the branch")} · ${branchLabel}`
                                }
                                data-iori-removal-branch-select={branch}
                                onCheckedChange={(value) =>
                                  setBranchPaths((current) =>
                                    value
                                      ? [...current, item.path]
                                      : current.filter(
                                          (path) => path !== item.path,
                                        ),
                                  )
                                }
                              />
                              <span>{t("Also delete the branch")}</span>
                            </label>
                          </div>
                        );
                      })}
                    </div>
                  </SettingsSection>
                )}
                {working.length > 0 && (
                  <SettingsSection
                    data-iori-removal-working={working
                      .map((work) => work.id)
                      .join(",")}
                    title={heading(t("Work in progress will be stopped"))}
                  >
                    <div className="section-rows">
                      {working.map((work) => (
                        <FieldRow
                          key={work.id}
                          label={<Name>{work.name}</Name>}
                          data-iori-removal-work={work.id}
                        >
                          <span data-iori-removal-work-state={work.state}>
                            {t(workStates[work.state])}
                          </span>
                        </FieldRow>
                      ))}
                    </div>
                  </SettingsSection>
                )}
              </>
            )}
            {!loading && removeCommandItems.length > 0 && (
              <div
                className="flex min-w-0 flex-col gap-1.5"
                data-iori-removal-command
              >
                <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                  <Checkbox
                    checked={runRemoveCommand}
                    onCheckedChange={(checked) =>
                      setRunRemoveCommand(checked === true)
                    }
                    data-iori-action="worktree-removal-run-command"
                  />
                  <span>{t("Run command before removal")}</span>
                </label>
                {(() => {
                  const source =
                    activeRemoveCommandItems.length > 0
                      ? activeRemoveCommandItems
                      : removeCommandItems;
                  const unique = Array.from(
                    new Set(source.map((item) => item.removeCommand!.trim())),
                  );
                  return unique.length === 1 ? (
                    <code
                      className="block max-w-full rounded bg-muted/60 px-2 py-1 font-mono text-[0.7rem] whitespace-pre-wrap text-muted-foreground"
                      title={unique[0]}
                    >
                      {unique[0]}
                    </code>
                  ) : (
                    <div className="flex flex-col gap-1 pl-6">
                      {source.map((item) => (
                        <div
                          key={item.path}
                          className="flex min-w-0 flex-wrap items-baseline gap-1.5 text-[0.7rem] text-muted-foreground"
                        >
                          <span>{name(item)}:</span>
                          <code
                            className="min-w-0 flex-auto rounded bg-muted/60 px-1.5 py-0.5 font-mono whitespace-pre-wrap"
                            title={item.removeCommand!.trim()}
                          >
                            {item.removeCommand!.trim()}
                          </code>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            )}
            {error && (
              <p
                className="m-0 text-xs leading-relaxed text-status-failed-text [overflow-wrap:anywhere]"
                role="alert"
              >
                {t(error)}
              </p>
            )}
          </DialogBody>
        )}
        <DialogFooter className="flex-col md:flex-col">
          {multiple && !loading && changed.length > 0 && (
            <p
              role="alert"
              aria-atomic="true"
              className="m-0 text-xs font-medium text-status-failed-text [overflow-wrap:anywhere]"
            >
              {heading(
                `${t("Uncommitted changes will be lost")} · ${t("Worktree")} × ${changed.length} · ${fileCount(changedFiles)}`,
                true,
              )}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:flex-wrap md:justify-end">
            <Button ref={cancel} variant="outline" onClick={onClose}>
              {t("Cancel")}
            </Button>
            {error ? (
              <Button
                // A retry after a failed deletion is the action to take; a failed
                // read is a recovery step beside the reason, not the main button.
                variant={preview ? "default" : "outline"}
                data-iori-action="worktree-removal-retry"
                pending={loading}
                onClick={() => {
                  setReload((value) => value + 1);
                }}
              >
                {t("Retry")}
              </Button>
            ) : (
              <Button
                variant="destructive"
                disabled={loading || !selected.length}
                onClick={remove}
                data-iori-action="worktree-removal-confirm"
              >
                {t("Delete")}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PreviousFailure({
  failure,
  t,
}: {
  failure: RemovalFailure;
  t: (key: string) => string;
}) {
  return (
    <div className="flex items-start gap-2 text-foreground" role="alert">
      <CircleAlert
        className="mt-1 size-4 shrink-0 text-status-failed"
        aria-hidden="true"
      />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="m-0 leading-relaxed [overflow-wrap:anywhere]">
          {t("Could not delete it last time. {reason}").replace(
            "{reason}",
            () => removalReason(failure, t),
          )}
        </p>
        {failure.stopped && (
          <p className="m-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
            {t("The CLI and Terminal in this worktree were stopped.")}
          </p>
        )}
        {!failure.locked && failure.gitOutput && (
          <NoticeOriginal text={failure.gitOutput} t={t} reserve />
        )}
      </div>
    </div>
  );
}
