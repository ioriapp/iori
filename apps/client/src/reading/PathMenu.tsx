import { preserveEditorDialogFocus } from "../external-editor/menu-actions.tsx";
import { translator } from "../i18n.ts";
import {
  Fragment,
  isValidElement,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "../components/ui/context-menu";
import { flushSync } from "react-dom";
import { Copy, Info, ListTree } from "lucide-react";
import { formatShortcut } from "./format.ts";
import { copyErrorKey } from "./clipboard.ts";
import { native } from "../native.ts";

export type MenuAction = {
  label: string;
  groupLabel?: string;
  openInEditor?: (
    position?: { line?: number; column?: number },
    returnFocus?: HTMLElement | null,
  ) => void;
  icon?: ReactNode;
  shortcut?: string;
  disabled?: boolean;
  destructive?: boolean;
  separatorBefore?: boolean;
  /** Skip Radix's focus restoration on menu close when the action moves focus elsewhere. */
  transfersFocus?: boolean | "after-close";
  action: string;
  run: () => void | Promise<void>;
};

/**
 * The right-click (long-press) menu of a path: copy the path, the path with
 * its line or line range, and any actions of the surface it is on.
 */
export function PathMenu({
  children,
  path,
  relativePath,
  mobileTitle,
  lines,
  editorPosition,
  editorGroupLabel,
  actions = [],
  leadingActions = [],
  separateActions = true,
  locale = "en",
  selectable = false,
  showIcons = true,
  onProperties,
}: {
  children: ReactNode;
  path: string;
  /** Path relative to the open folder, for "Copy relative path". */
  relativePath?: string;
  mobileTitle?: string;
  /** 1-based line or line range for "Copy path with line"; omitted for a whole file. */
  lines?: { start: number; end: number };
  editorPosition?: { line?: number; column?: number };
  editorGroupLabel?: string;
  actions?: MenuAction[];
  leadingActions?: MenuAction[];
  separateActions?: boolean;
  locale?: string;
  /** Text surfaces leave touch long-press and selection to the OS. */
  selectable?: boolean;
  showIcons?: boolean;
  onProperties?: (returnFocus: HTMLElement) => void;
}) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  const [touch, setTouch] = useState(false);
  const skipCloseAutoFocus = useRef(false);
  const afterClose = useRef<MenuAction["run"]>(undefined);
  const focusBeforeMenu = () => {
    const active = document.activeElement;
    return active instanceof HTMLElement && active !== document.body
      ? active
      : triggerRef.current;
  };
  const editorFocus = useRef<HTMLElement | null>(null);
  const openingEditor = useRef(false);
  const t = translator(locale);
  const leading = leadingActions.filter((item) => !item.destructive);
  const trailing = actions.filter((item) => !item.destructive);
  const destructive = [...leadingActions, ...actions].filter(
    (item) => item.destructive,
  );
  const run = async (
    task: () => void | Promise<void>,
    { transfersFocus, copy }: { transfersFocus?: boolean; copy?: boolean },
  ) => {
    try {
      if (transfersFocus) skipCloseAutoFocus.current = true;
      await task();
      setError(undefined);
      setOpen(false);
    } catch (cause) {
      skipCloseAutoFocus.current = false;
      setError(
        copy
          ? await copyErrorKey(cause)
          : "That did not work. Select it again.",
      );
    }
  };
  const copyPath = (value: string) =>
    run(() => native.clipboardWrite(value), { copy: true });
  const renderAction = (item: MenuAction, index: number) => {
    const groupLabel =
      item.groupLabel ??
      (item.action === "open-in-external-editor"
        ? editorGroupLabel
        : undefined);
    const shortcut = item.shortcut && formatShortcut(item.shortcut);
    return (
      <Fragment key={item.action}>
        {item.separatorBefore && index > 0 && <ContextMenuSeparator />}
        {groupLabel && <ContextMenuLabel>{groupLabel}</ContextMenuLabel>}
        <ContextMenuItem
          data-iori-action={item.action}
          disabled={item.disabled}
          variant={item.destructive ? "destructive" : "default"}
          onSelect={(event) => {
            event.preventDefault();
            if (item.openInEditor) {
              openingEditor.current = true;
              setOpen(false);
              setError(undefined);
              item.openInEditor(editorPosition, editorFocus.current);
              return;
            }
            if (item.transfersFocus === "after-close") {
              // Wait until Radix has released the menu's focus trap.
              afterClose.current = item.run;
              setOpen(false);
              return;
            }
            void run(item.run, {
              transfersFocus: item.transfersFocus,
              copy: item.action.startsWith("copy-"),
            });
          }}
        >
          {showIcons && item.icon}
          {item.label}
          {shortcut && <ContextMenuShortcut>{shortcut}</ContextMenuShortcut>}
        </ContextMenuItem>
      </Fragment>
    );
  };
  return (
    <ContextMenu
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) {
          skipCloseAutoFocus.current = false;
          editorFocus.current ??= focusBeforeMenu();
        } else setError(undefined);
      }}
    >
      <ContextMenuTrigger
        ref={triggerRef}
        asChild={isValidElement(children)}
        selectable={selectable}
        disabled={selectable && touch}
        style={selectable ? { WebkitTouchCallout: "default" } : undefined}
        onPointerDownCapture={(event) => {
          if (event.button === 2) editorFocus.current = focusBeforeMenu();
          if (!selectable) return;
          const nativeSelection =
            event.pointerType !== "mouse" &&
            Boolean(
              (event.target as Element).closest(
                ".reading-line-text, .reading-markdown, .cm-content",
              ),
            );
          // The trigger must know before this pointerdown bubbles whether Radix
          // or the OS owns its long press, including the first touch on a gutter.
          if (nativeSelection !== touch)
            flushSync(() => setTouch(nativeSelection));
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        collisionPadding={8}
        className="max-w-(--radix-context-menu-content-available-width)"
        onCloseAutoFocus={(event) => {
          const returnFocus = editorFocus.current;
          editorFocus.current = null;
          const task = afterClose.current;
          if (task) {
            afterClose.current = undefined;
            event.preventDefault();
            void run(task, {});
            return;
          }
          if (openingEditor.current) {
            openingEditor.current = false;
            preserveEditorDialogFocus(event);
            if (!event.defaultPrevented && returnFocus?.isConnected) {
              event.preventDefault();
              returnFocus.focus({ preventScroll: true });
            }
            return;
          }
          if (!skipCloseAutoFocus.current) return;
          skipCloseAutoFocus.current = false;
          event.preventDefault();
        }}
      >
        {mobileTitle && (
          <ContextMenuLabel className="hidden max-w-[calc(100vw-2rem)] whitespace-pre-wrap wrap-anywhere mobile:block pointer-coarse:block">
            {mobileTitle}
          </ContextMenuLabel>
        )}
        {leading.map(renderAction)}
        {leading.length > 0 && <ContextMenuSeparator />}
        <ContextMenuItem
          onSelect={(event) => {
            event.preventDefault();
            void copyPath(path);
          }}
          data-iori-action="copy-path"
        >
          {showIcons && <Copy />}
          {t("Copy path")}
        </ContextMenuItem>
        {relativePath && (
          <ContextMenuItem
            onSelect={(event) => {
              event.preventDefault();
              void copyPath(relativePath);
            }}
            data-iori-action="copy-relative-path"
          >
            {showIcons && <Copy />}
            {t("Copy relative path")}
          </ContextMenuItem>
        )}
        {lines && (
          <ContextMenuItem
            onSelect={(event) => {
              event.preventDefault();
              void copyPath(
                `${path}:${lines.start}${lines.end !== lines.start ? `-${lines.end}` : ""}`,
              );
            }}
            data-iori-action="copy-line-path"
          >
            {showIcons && <ListTree />}
            {t("Copy path with line")}
          </ContextMenuItem>
        )}
        {trailing.length > 0 && separateActions && <ContextMenuSeparator />}
        {trailing.map(renderAction)}
        {onProperties && (
          <>
            <ContextMenuSeparator />
            {renderAction(
              {
                action: "file-properties",
                label: t("Properties"),
                icon: <Info />,
                transfersFocus: true,
                run: () => {
                  const trigger = triggerRef.current;
                  if (trigger)
                    onProperties(
                      trigger.closest<HTMLElement>('[role="tree"]') ??
                        trigger.querySelector<HTMLElement>(
                          '[role="tab"], [role="tree"]',
                        ) ??
                        trigger,
                    );
                },
              },
              0,
            )}
          </>
        )}
        {destructive.length > 0 && <ContextMenuSeparator />}
        {destructive.map(renderAction)}
        {error && (
          <p className="mx-2 my-1 text-xs text-status-failed-text" role="alert">
            {t(error)}
          </p>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
