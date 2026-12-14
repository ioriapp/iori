import { createContext, useContext, useState } from "react";
import type {
  HostInfo,
  TerminalListResult,
  TerminalSummary,
} from "@iori/protocol";
import { ArrowRightLeft, History } from "lucide-react";
import { ContextMenuItem } from "../components/ui/context-menu.tsx";
import { DropdownMenuItem } from "../components/ui/dropdown-menu.tsx";

export type Target = { host: HostInfo; terminal: TerminalSummary; key: string };
export type Actions = {
  hosts: HostInfo[];
  terminalLists: Record<string, TerminalListResult>;
  open: (target: Target) => void;
  showPrevious: (target: Target) => void;
};
export const SessionContext = createContext<Actions | undefined>(undefined);

export function ParentSessionMenuItems({
  hostKey,
  terminalId,
  dropdown,
  sidebar,
  t,
}: {
  hostKey: string;
  terminalId?: string;
  dropdown?: boolean;
  sidebar?: boolean;
  t: (key: string) => string;
}) {
  const actions = useContext(SessionContext);
  // Menu content mounts on open. Do not retarget an open menu after another
  // device switches the parent, including when a tab retains its identity.
  const [target] = useState(() => {
    const host = actions?.hosts.find((item) => item.publicKey === hostKey);
    const terminal = actions?.terminalLists[hostKey]?.terminals.find(
      (item) => item.id === terminalId,
    );
    if (
      !host ||
      !terminal?.teamConversation ||
      terminal.teamChild ||
      terminal.teamPreviousParent
    )
      return;
    return { host, terminal, key: JSON.stringify([hostKey, terminal.id]) };
  });
  if (!target || !actions) return null;
  const Item = dropdown ? DropdownMenuItem : ContextMenuItem;
  return (
    <>
      <Item
        data-iori-action="team-handoff"
        onSelect={() => actions.open(target)}
      >
        <ArrowRightLeft className="size-3.5" aria-hidden="true" />
        {t("Hand off to a new session…")}
      </Item>
      {sidebar && target.terminal.previousParentTerminalId && (
        <Item
          data-iori-action="team-previous-parent"
          onSelect={() => actions.showPrevious(target)}
        >
          <History className="size-3.5" aria-hidden="true" />
          {t("Open the previous session’s final screen")}
        </Item>
      )}
    </>
  );
}
