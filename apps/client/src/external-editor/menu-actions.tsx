import {
  createContext,
  useContext,
  useEffect,
  type RefObject,
  type ReactElement,
} from "react";
import { SquareArrowOutUpRight } from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "../components/ui/context-menu.tsx";
import { DropdownMenuItem } from "../components/ui/dropdown-menu.tsx";
import type { CodeEditorHandle } from "../files/CodeEditorSurface.tsx";
import type { MenuAction } from "../reading/PathMenu.tsx";
import type { Translate } from "../settings/shared.tsx";
import {
  resolveExternalEditorEntry,
  type ExternalEditorMenuItem,
} from "./selection.ts";
import { externalEditorStore, useExternalEditorStore } from "./store.ts";
import type { ExternalEditorTarget } from "./types.ts";

export type EditorHost = {
  hostLabel: string;
  isLocalHost?: boolean;
  hostOs?: string;
  installerSshDestination?: string;
};

export const ExternalEditorContext = createContext<{
  hosts: ReadonlyMap<string, EditorHost>;
  defaultEditorId?: string;
  saveDefault?: (id: string) => Promise<boolean>;
}>({ hosts: new Map() });

export type EditorLocation = Pick<ExternalEditorTarget, "line" | "column">;

// A second Files view, Git or Terminal can refer to the same buffer.
const buffers = new Set<{
  hostKey: string;
  path: string;
  ref: RefObject<CodeEditorHandle | null>;
}>();
export function useEditorBuffer(
  hostKey: string,
  path: string | undefined,
  ref: RefObject<CodeEditorHandle | null>,
) {
  useEffect(() => {
    if (!path) return;
    const buffer = { hostKey, path, ref };
    buffers.add(buffer);
    return () => {
      buffers.delete(buffer);
    };
  }, [hostKey, path, ref]);
}
export function useExternalEditorActions(hostKey: string, t: Translate) {
  const state = useExternalEditorStore();
  const { hosts, defaultEditorId } = useContext(ExternalEditorContext);
  const host = hosts.get(hostKey);
  if (!host || !state.enabled) return (): MenuAction[] => [];
  const mode: ExternalEditorTarget["mode"] = host.isLocalHost ? "local" : "ssh";
  const destination = state.destinations.get(hostKey);
  const { primary, secondary } = resolveExternalEditorEntry({
    ...state,
    mode,
    defaultEditorId,
    hasSavedSshDestination:
      destination?.status === "ready" && !!destination.value,
  });
  return (
    path: string,
    targetKind: "file" | "folder",
    location?: EditorLocation | (() => EditorLocation | undefined),
    workingTreeLabel = false,
  ): MenuAction[] => {
    if (!path) return [];
    const item = ({
      action,
      labelKey,
      editor,
    }: ExternalEditorMenuItem): MenuAction => {
      const openInEditor = (
        position?: EditorLocation,
        returnFocus?: HTMLElement | null,
      ) => {
        const editors =
          targetKind === "file"
            ? Array.from(buffers).flatMap((buffer) =>
                buffer.hostKey === hostKey &&
                buffer.path === path &&
                buffer.ref.current
                  ? [buffer.ref.current]
                  : [],
              )
            : [];
        void externalEditorStore.requestOpen(
          {
            hostKey,
            hostLabel: host.hostLabel,
            mode,
            remoteOs: mode === "ssh" ? host.hostOs : undefined,
            path,
            targetKind,
            ...(workingTreeLabel
              ? {}
              : (position ??
                (typeof location === "function" ? location() : location))),
            ...(editors.length
              ? {
                  unsavedInFiles: editors.some((editor) =>
                    editor.hasPendingChanges(),
                  ),
                  waitForPendingSave: async () =>
                    (
                      await Promise.all(
                        editors.map((editor) => editor.waitForPendingSave()),
                      )
                    ).some(Boolean),
                }
              : {}),
          },
          {
            action,
            returnFocus,
            defaultEditorId,
            installerDestination: host.installerSshDestination,
          },
        );
      };
      return {
        groupLabel:
          workingTreeLabel && action !== "another"
            ? t("Working tree")
            : undefined,
        label: t(labelKey).replace("{editor}", () => editor?.name ?? ""),
        icon: <SquareArrowOutUpRight />,
        action:
          action === "another"
            ? "open-in-another-editor"
            : "open-in-external-editor",
        transfersFocus: true,
        openInEditor,
        run: () => openInEditor(),
      };
    };
    return secondary ? [item(primary), item(secondary)] : [item(primary)];
  };
}

export function preserveEditorDialogFocus(event: Event) {
  if (externalEditorStore.getSnapshot().dialog) event.preventDefault();
}

export function EditorMenuItems({
  actions,
  dropdown,
  showIcons = true,
  returnFocus,
  onSelect,
}: {
  actions: MenuAction[];
  dropdown?: boolean;
  showIcons?: boolean;
  returnFocus?: HTMLElement | null;
  onSelect?: () => void;
}) {
  const Item = dropdown ? DropdownMenuItem : ContextMenuItem;
  return actions.map(({ action, openInEditor, run, icon, label }) => (
    <Item
      key={action}
      data-iori-action={action}
      onSelect={(event) => {
        onSelect?.();
        if (!openInEditor) return void run();
        const menu = (event.target as HTMLElement).closest('[role="menu"]');
        const triggerId = menu?.getAttribute("aria-labelledby");
        const trigger =
          returnFocus ??
          (triggerId
            ? document.getElementById(triggerId)
            : document.querySelector<HTMLElement>(
                '[data-slot="context-menu-trigger"][data-state="open"]',
              ));
        openInEditor(undefined, trigger);
      }}
    >
      {showIcons && icon}
      {label}
    </Item>
  ));
}

export function EditorFolderMenu({
  children,
  actions,
}: {
  children: ReactElement;
  actions: MenuAction[];
}) {
  if (!actions.length) return children;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={preserveEditorDialogFocus}>
        <EditorMenuItems actions={actions} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
