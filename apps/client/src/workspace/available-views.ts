import type { TerminalSummary } from "@iori/protocol";
import type { WorkspaceTab } from "../workspace-panel.tsx";

export type LauncherView =
  "files" | "git" | "ci" | "issues" | "board" | "preview";

export function availableViews(
  git: boolean,
  hasIssues: boolean,
  preview: boolean,
  terminals: readonly TerminalSummary[],
  tabs: readonly Pick<WorkspaceTab, "kind">[],
): LauncherView[] {
  const views: LauncherView[] = [];
  const include = (kind: LauncherView, available: boolean) => {
    if (available || tabs.some((tab) => tab.kind === kind)) views.push(kind);
  };
  include("preview", preview);
  views.push("files");
  include("git", git);
  include("ci", git);
  include("issues", git && hasIssues);
  include(
    "board",
    terminals.some(
      (t) => t.teamConversation && !t.teamChild && !t.teamPreviousParent,
    ),
  );
  return views;
}
