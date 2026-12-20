import {
  creationOrder,
  type TerminalCloseItem,
  type TerminalListResult,
  type TerminalSummary,
  type Worktree,
} from "@iori/protocol";
import { hostPathKey } from "../host-path.ts";
import { basename, terminalTitle, worktreeLabel } from "../workspace-labels.ts";

export type NumberedTerminal = TerminalSummary;
export type NumberedCloseItem = TerminalCloseItem;
export type NumberedTitle = { title: string; displayNumber: number };
export type NumberedTitles = ReadonlyMap<string, NumberedTitle>;
export type ClosePreview = {
  items: NumberedCloseItem[];
  selectedIds: Set<string>;
  displayNumbers: Map<string, number>;
};

export function formatTerminalNumber(n: number) {
  return `#${n}`;
}

export function withTerminalNumber(title: string, n?: number) {
  return n === undefined ? title : `${title} ${formatTerminalNumber(n)}`;
}

export function teamConversationTitle(terminal: TerminalSummary) {
  const rawTitle = terminalTitle(terminal.title).trim();
  const oscTitle =
    rawTitle !== terminal.cli?.name && rawTitle !== terminal.shell
      ? rawTitle
      : "";
  return terminal.teamGoal?.trim() || oscTitle;
}

export function canonicalTerminalName(
  terminal: TerminalSummary,
  shellLabel: (id: string) => string,
) {
  if (terminal.runCommand) return terminal.runCommand.name;
  if (terminal.teamConversation && !terminal.teamChild) {
    return (
      teamConversationTitle(terminal) ||
      terminal.teamName?.trim() ||
      terminal.cli?.name ||
      shellLabel(terminal.shell)
    );
  }
  return (
    terminalTitle(terminal.title).trim() ||
    terminal.cli?.name ||
    shellLabel(terminal.shell)
  );
}

type NumberOptions = {
  childTerminalIds?: ReadonlySet<string>;
  shellLabel?: (id: string) => string;
  closeItems?: readonly NumberedCloseItem[];
};

function hasNumber(
  item: NumberedCloseItem,
): item is NumberedCloseItem & { displayNumber: number } {
  return item.displayNumber !== undefined;
}

/** Use the complete list for one Host, before filtering or selecting tabs. */
export function duplicateTerminalNumbers(
  terminals: readonly NumberedTerminal[],
  { childTerminalIds, shellLabel = (id) => id, closeItems }: NumberOptions = {},
): Map<string, number> {
  const byId = new Map<string, NumberedCloseItem>();
  const paths =
    closeItems &&
    new Set(closeItems.map((item) => hostPathKey(item.worktreePath)));
  for (const terminal of terminals) {
    const worktreePath = terminal.worktreePath ?? terminal.cwd;
    if (
      terminal.teamChild ||
      terminal.teamPreviousParent ||
      childTerminalIds?.has(terminal.id) ||
      (paths && !paths.has(hostPathKey(worktreePath)))
    )
      continue;
    byId.set(terminal.id, {
      id: terminal.id,
      name: canonicalTerminalName(terminal, shellLabel),
      createdAt: terminal.createdAt,
      displayNumber: terminal.displayNumber,
      worktreePath,
    });
  }
  // A close preview may arrive ahead of a title update or a new Terminal.
  for (const item of closeItems ?? []) {
    byId.set(item.id, {
      ...item,
      displayNumber: hasNumber(item)
        ? item.displayNumber
        : byId.get(item.id)?.displayNumber,
    });
  }
  const worktrees = new Map<string, NumberedCloseItem[]>();
  for (const item of byId.values()) {
    const path = hostPathKey(item.worktreePath);
    const group = worktrees.get(path);
    if (group) group.push(item);
    else worktrees.set(path, [item]);
  }
  const numbers = new Map<string, number>();
  for (const group of worktrees.values()) {
    if (group.length < 2) continue;
    // Older Hosts do not store a number. Count every eligible name, even
    // singletons, so a title change cannot change the creation order.
    if (!group.every(hasNumber)) group.sort(creationOrder);
    const counts = new Map<string, number>();
    for (const { name } of group) counts.set(name, (counts.get(name) ?? 0) + 1);
    group.forEach((item, index) => {
      if ((counts.get(item.name) ?? 0) > 1)
        numbers.set(item.id, hasNumber(item) ? item.displayNumber : index + 1);
    });
  }
  return numbers;
}

export function terminalShellLabel(shells: TerminalListResult["shells"]) {
  return (id: string) => shells.find((shell) => shell.id === id)?.label ?? id;
}

export function numberedTerminalTitles(
  { terminals, shells }: TerminalListResult,
  childTerminalIds?: ReadonlySet<string>,
): NumberedTitles {
  const shellLabel = terminalShellLabel(shells);
  const numbers = duplicateTerminalNumbers(terminals, {
    childTerminalIds,
    shellLabel,
  });
  const titles = new Map<string, NumberedTitle>();
  for (const terminal of terminals) {
    const displayNumber = numbers.get(terminal.id);
    if (displayNumber !== undefined)
      titles.set(terminal.id, {
        title: canonicalTerminalName(terminal, shellLabel),
        displayNumber,
      });
  }
  return titles;
}

export function terminalClosePreview(
  selected: readonly NumberedCloseItem[],
  list: TerminalListResult | undefined,
  childTerminalIds: ReadonlySet<string>,
  previous?: ClosePreview,
): ClosePreview {
  const shellLabel = terminalShellLabel(list?.shells ?? []);
  const summaries = new Map(
    list?.terminals.map((terminal) => [terminal.id, terminal]),
  );
  const selectedIds = new Set(selected.map((item) => item.id));
  // The Host only rechecks selected rows. Keep excluded rows in the same
  // comparison, including any title updates received since the preview.
  const unchecked = previous
    ? previous.items.filter((item) => !previous.selectedIds.has(item.id))
    : [];
  const items = [...selected, ...unchecked];
  const closeItems = items.map((item) => {
    const summary = summaries.get(item.id);
    if (summary && !selectedIds.has(item.id))
      return { ...item, name: canonicalTerminalName(summary, shellLabel) };
    if (item.isTeamParent || summary?.runCommand) return item;
    // Older Hosts use the raw window title or shell ID in the preview.
    const name =
      summary && item.name === (summary.title || summary.shell)
        ? canonicalTerminalName(summary, shellLabel)
        : terminalTitle(item.name).trim();
    return name && name !== item.name ? { ...item, name } : item;
  });
  const displayNumbers = duplicateTerminalNumbers(list?.terminals ?? [], {
    shellLabel,
    childTerminalIds,
    closeItems,
  });
  for (const [id, number] of previous?.displayNumbers ?? [])
    displayNumbers.set(id, number);
  return {
    items: items.map((item, index) =>
      displayNumbers.has(item.id) ? closeItems[index] : item,
    ),
    selectedIds,
    displayNumbers,
  };
}

/** Only compare the non-archived worktrees included in this repository action. */
export function disambiguateWorktreeLabels(
  worktrees: readonly Pick<Worktree, "path" | "branch">[],
  repoPath: string,
): Record<string, string> {
  const groups = new Map<string, string[]>();
  for (const { path, branch } of worktrees) {
    const label = worktreeLabel(branch, path, repoPath);
    const paths = groups.get(label);
    if (paths) paths.push(path);
    else groups.set(label, [path]);
  }
  const labels: Record<string, string> = {};
  for (const [label, paths] of groups) {
    const keys = paths.map(hostPathKey);
    for (const path of paths) {
      const key = hostPathKey(path);
      if (paths.length === 1) {
        labels[key] = label;
        continue;
      }
      const parts = path.replace(/[\\/]+$/u, "").split(/[\\/]/u);
      const keyParts = key.split("/");
      let depth = 1;
      while (depth < parts.length) {
        const tail = `/${keyParts.slice(-depth).join("/")}`;
        if (!keys.some((other) => other !== key && other.endsWith(tail))) break;
        depth++;
      }
      const suffix =
        depth === 1 ? basename(path) : parts.slice(-depth).join("/");
      labels[key] = `${label} · ${suffix}`;
    }
  }
  return labels;
}
