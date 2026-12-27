import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
  type ReactNode,
} from "react";
import { cn } from "cn";
import {
  ArrowRight,
  AudioWaveform,
  Bookmark,
  ClipboardPaste,
  Ellipsis,
  Image,
  type LucideIcon,
  Maximize2,
  MessageSquareText,
  Monitor,
  Send,
  Settings,
  Smartphone,
  Undo2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetClose,
  SheetTrigger,
} from "@/components/ui/sheet";
import { registerLowerBand } from "../components/flow/lower-band-inset.ts";
import { batchInputHeight } from "./mobile-input.ts";
import {
  TERMINAL_ACCESSORY_ACTION_IDS,
  terminalAccessoryBandItems,
  type TerminalAccessoryActionId,
  type TerminalAccessoryLayout,
} from "./terminal-accessory-layout.ts";

import type {
  TerminalAccessoryKey,
  TerminalShortcutModifier,
} from "./terminal-accessory-keys.ts";

export type MobileInputHandle = {
  paste: (text: string) => void;
  insertSnippet: (text: string) => boolean;
  focusDraft: () => void;
  isDraft: (target: EventTarget) => boolean;
};

type Props = {
  handle: Ref<MobileInputHandle>;
  visible: boolean;
  /** The pane owns this so Android back closes it before leaving the View. */
  expanded: boolean;
  setExpanded: (value: boolean) => void;
  keys: TerminalAccessoryKey[];
  layout?: TerminalAccessoryLayout;
  swipeKeys: Map<string, TerminalAccessoryKey>;
  modifiers: TerminalShortcutModifier[];
  attachInput: (input: HTMLTextAreaElement) => () => void;
  showButtonNames: boolean;
  isCli?: boolean;
  live: boolean;
  desktopWidth: boolean;
  disabled: boolean;
  pasteDisabled: boolean;
  imagesDisabled: boolean;
  pasteNotice: ReactNode;
  batchText: string;
  onLive: (value: boolean) => void;
  onWidth: (value: boolean) => void;
  onBatchText: (value: string) => void;
  onBatchBlur: () => void;
  onBatchSend: () => boolean;
  onPaste: () => void;
  onImages: () => void;
  onOpenSnippets?: () => void;
  onOpenKeyboardSettings?: () => void;
  snippetsDisabled?: boolean;
  onKey: (key: TerminalAccessoryKey) => void;
  t: (key: string) => string;
};

type BandAction = {
  Icon: LucideIcon;
  label: string;
  target?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  marker?: string;
};

const toolbarButtonClass =
  "h-10 min-h-[40px] min-w-[40px] shrink-0 gap-1 px-1 text-xs";

type DraftSelection = Parameters<HTMLTextAreaElement["setSelectionRange"]>;

function draftSelection(input: HTMLTextAreaElement): DraftSelection {
  return [input.selectionStart, input.selectionEnd, input.selectionDirection];
}

function focusDraft(input: HTMLTextAreaElement, selection: DraftSelection) {
  input.focus({ preventScroll: true });
  input.setSelectionRange(...selection);
  revealDraftCaret(input);
}

function revealDraftCaret(textarea: HTMLTextAreaElement) {
  if (
    document.activeElement !== textarea ||
    textarea.scrollHeight <= textarea.clientHeight
  )
    return;
  const position =
    textarea.selectionDirection === "backward"
      ? textarea.selectionStart
      : textarea.selectionEnd;
  if (position === textarea.value.length) {
    textarea.scrollTop = textarea.scrollHeight;
    return;
  }

  // Measure the wrapped line without changing the selection or interrupting
  // composition. Keep the rest of the word so it wraps as in the textarea.
  const mirror = document.createElement("div");
  mirror.className = textarea.className;
  const style = getComputedStyle(textarea);
  Object.assign(mirror.style, {
    fontSize: style.fontSize,
    lineHeight: style.lineHeight,
    position: "fixed",
    visibility: "hidden",
    display: "block",
    width: `${textarea.clientWidth}px`,
    overflow: "hidden",
    border: "none",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  });
  const caret = document.createElement("span");
  caret.textContent = textarea.value.slice(position);
  mirror.append(textarea.value.slice(0, position), caret);
  textarea.after(mirror);
  const top = caret.offsetTop;
  const bottom = top + parseFloat(style.lineHeight);
  mirror.remove();
  if (top < textarea.scrollTop) textarea.scrollTop = top;
  else if (bottom > textarea.scrollTop + textarea.clientHeight)
    textarea.scrollTop = bottom - textarea.clientHeight;
}

function observeDraftSize(
  textarea: HTMLTextAreaElement,
  resizeField?: () => void,
) {
  let height = textarea.clientHeight;
  const observer = new ResizeObserver(() => {
    resizeField?.();
    // The keyboard can shrink the field after the browser revealed the caret.
    if (textarea.clientHeight < height) revealDraftCaret(textarea);
    height = textarea.clientHeight;
  });
  observer.observe(textarea);
  // A taller viewport can lift the CSS limit without resizing the capped field.
  if (resizeField)
    observer.observe(
      textarea.closest(".iori-web-viewport") ?? document.documentElement,
    );
  return () => observer.disconnect();
}

export function MobileInputControls({
  handle,
  visible,
  expanded,
  setExpanded,
  keys,
  layout,
  swipeKeys,
  modifiers,
  attachInput,
  showButtonNames: names,
  isCli = false,
  live,
  desktopWidth,
  disabled,
  batchText,
  onLive,
  onWidth,
  onBatchText,
  onBatchBlur,
  onBatchSend,
  onPaste,
  pasteDisabled,
  imagesDisabled,
  pasteNotice,
  onImages,
  onOpenSnippets,
  onOpenKeyboardSettings,
  snippetsDisabled,
  onKey,
  t,
}: Props) {
  const showButtonNames = layout?.showButtonNames ?? names;
  const items = useMemo(
    () =>
      layout
        ? terminalAccessoryBandItems(layout).filter((item) => item.visible)
        : [
            ...TERMINAL_ACCESSORY_ACTION_IDS.map((id) => ({
              kind: "action" as const,
              id,
            })),
            ...keys.map((key) => ({ kind: "key" as const, id: key.id, key })),
          ],
    [layout, keys],
  );
  const field = useRef<HTMLTextAreaElement>(null);
  const expandedField = useRef<HTMLTextAreaElement>(null);
  const keyStrip = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const selection = useRef<DraftSelection>([0, 0]);
  const bindField = useCallback(
    (input: HTMLTextAreaElement | null) => {
      field.current = input;
      if (!input) return;
      const detach = attachInput(input);
      return () => {
        detach();
        field.current = null;
      };
    },
    [attachInput],
  );
  const bindExpandedField = useCallback(
    (input: HTMLTextAreaElement | null) => {
      expandedField.current = input;
      if (!input) return;
      const detach = attachInput(input);
      const stopObserving = observeDraftSize(input);
      return () => {
        // Radix calls onCloseAutoFocus after the expanded field unmounts.
        if (restoreFocus.current) selection.current = draftSelection(input);
        stopObserving();
        detach();
        expandedField.current = null;
      };
    },
    [attachInput],
  );
  const [undo, setUndo] = useState<{
    before: string;
    after: string;
    selection: DraftSelection;
  }>();
  useEffect(() => {
    if (undo && undo.after !== batchText) setUndo(undefined);
  }, [batchText, undo]);
  const pendingSelectionRef = useRef<DraftSelection | null>(null);
  useLayoutEffect(() => {
    const range = pendingSelectionRef.current;
    if (!range) return;
    pendingSelectionRef.current = null;
    const input = expandedField.current ?? field.current;
    if (!input) return;
    input.setSelectionRange(...range);
    revealDraftCaret(input);
  }, [batchText]);
  const insertText = (text: string, snippet = false) => {
    const input = expandedField.current ?? field.current;
    if (!input) return false;
    const before = batchText;
    const range = draftSelection(input);
    const start = input.selectionStart;
    const inserted = text.replace(/\r\n?/g, "\n");
    const after =
      before.slice(0, start) + inserted + before.slice(input.selectionEnd);
    const caret = start + inserted.length;
    if (after === before) {
      input.setSelectionRange(caret, caret);
      return true;
    }
    pendingSelectionRef.current = [caret, caret];
    setUndo(snippet ? { before, after, selection: range } : undefined);
    onBatchText(after);
    return true;
  };
  useImperativeHandle(handle, () => ({
    insertSnippet: (text) => insertText(text, true),
    focusDraft() {
      const input = expandedField.current ?? field.current;
      if (input) focusDraft(input, draftSelection(input));
    },
    isDraft(target) {
      return target === field.current || target === expandedField.current;
    },
    paste: insertText,
  }));
  const resizeField = useCallback(() => {
    const textarea = field.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    const style = getComputedStyle(textarea);
    const height = batchInputHeight(
      textarea.scrollHeight,
      parseFloat(style.lineHeight),
      parseFloat(style.paddingTop) + parseFloat(style.paddingBottom),
      parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth),
    );
    const limit = style.maxHeight.endsWith("px")
      ? parseFloat(style.maxHeight)
      : NaN;
    if (Number.isFinite(limit)) {
      textarea.style.height = `${Math.min(height, limit)}px`;
    } else {
      // min(100%, …) can stay unresolved until layout. Use the resulting
      // border-box height so the flex row reserves only the visible space.
      textarea.style.height = `${height}px`;
      const used = parseFloat(style.height);
      if (used < height) textarea.style.height = `${used}px`;
    }
  }, []);
  useLayoutEffect(() => {
    if (visible) resizeField();
  }, [batchText, live, expanded, visible, resizeField]);
  useLayoutEffect(() => {
    const textarea = field.current;
    if (!visible || !textarea) return;
    return observeDraftSize(textarea, resizeField);
  }, [live, visible, resizeField]);
  useLayoutEffect(() => {
    const strip = keyStrip.current;
    if (!visible || !strip) return;
    const update = () => {
      strip.dataset.right = String(
        strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1,
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(strip);
    for (const button of strip.children) observer.observe(button);
    strip.addEventListener("scroll", update);
    update();
    return () => {
      observer.disconnect();
      strip.removeEventListener("scroll", update);
    };
  }, [visible, items]);
  const send = () => {
    if (!onBatchSend()) return;
    if (expanded) restoreFocus.current = true;
    setExpanded(false);
  };
  const inputPlaceholder = isCli ? t("Type a message…") : t("Type a command…");
  const actions: Record<TerminalAccessoryActionId, BandAction> = {
    "action:inputMode": {
      Icon: live ? AudioWaveform : MessageSquareText,
      label: live ? t("Live") : t("Batch"),
      target: live ? t("Switch to batch input") : t("Switch to live input"),
      pressed: live,
      onClick: () => onLive(!live),
      marker: live ? "terminal-input-live" : "terminal-input-batch",
    },
    "action:widthMode": {
      Icon: desktopWidth ? Monitor : Smartphone,
      label: desktopWidth ? t("Desktop") : t("Phone"),
      target: desktopWidth ? t("Device width") : t("Desktop width"),
      pressed: desktopWidth,
      onClick: () => onWidth(!desktopWidth),
      marker: "terminal-width-toggle",
    },
    "action:paste": {
      Icon: ClipboardPaste,
      label: t("Paste"),
      disabled: pasteDisabled,
      onClick: onPaste,
      marker: "terminal-paste",
    },
    "action:snippets": {
      Icon: Bookmark,
      label: t("Snippets"),
      disabled: snippetsDisabled || !onOpenSnippets,
      onClick: onOpenSnippets,
    },
    "action:image": {
      Icon: Image,
      label: t("Image"),
      disabled: imagesDisabled,
      onClick: onImages,
      marker: "terminal-images",
    },
  };
  const undoButton = undo && undo.after === batchText && (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="size-10 min-h-[40px] min-w-[40px] shrink-0"
      aria-label={t("Undo")}
      title={t("Undo")}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        const input = expandedField.current ?? field.current;
        if (!input || input.value !== undo.after) return;
        input.focus({ preventScroll: true });
        pendingSelectionRef.current = undo.selection;
        onBatchText(undo.before);
        setUndo(undefined);
      }}
    >
      <Undo2 />
    </Button>
  );
  const sendButton = (
    <Button
      type="button"
      variant="secondary"
      size="icon-sm"
      className="size-10 min-h-[40px] min-w-[40px] shrink-0"
      onMouseDown={(event) => event.preventDefault()}
      onClick={send}
      aria-label={t("Send")}
      data-iori-action="terminal-batch-send"
      disabled={disabled || !batchText}
    >
      <Send />
    </Button>
  );
  return (
    <div
      ref={registerLowerBand}
      className={cn(
        "mobile-terminal-controls terminal-mobile-controls z-(--z-sticky) max-h-[calc(100%-2.5rem)] w-full shrink-0 flex-col border-t border-border bg-background",
        visible ? "flex" : "hidden",
        live && "pb-1",
      )}
      data-iori-panel="terminal-mobile-controls"
    >
      <div className="flex min-h-[44px] min-w-0 items-center pl-1 py-0.5">
        <div
          ref={keyStrip}
          className="no-scrollbar flex min-w-0 flex-1 touch-pan-x items-center gap-0.5 overflow-x-auto overflow-y-hidden pr-1 whitespace-nowrap data-[right=true]:[mask-image:linear-gradient(to_right,var(--foreground)_calc(100%-1.5rem),transparent)]"
        >
          {items.map((item) => {
            if (item.kind === "key") {
              const { key } = item;
              return (
                <AccessoryButton
                  key={key.id}
                  accessory={key}
                  swipeKey={swipeKeys.get(key.id)}
                  pressed={
                    key.modifier ? modifiers.includes(key.modifier) : undefined
                  }
                  disabled={disabled}
                  onKey={onKey}
                  t={t}
                />
              );
            }
            const {
              Icon,
              label,
              target,
              pressed,
              disabled: unavailable,
              onClick,
              marker,
            } = actions[item.id];
            return (
              <Button
                key={item.id}
                type="button"
                variant={
                  item.id === "action:inputMode" && live ? "secondary" : "ghost"
                }
                size={showButtonNames ? "sm" : "icon-sm"}
                className={toolbarButtonClass}
                onMouseDown={(event) => event.preventDefault()}
                onClick={onClick}
                disabled={unavailable}
                aria-pressed={pressed}
                aria-label={target ?? label}
                title={item.id === "action:inputMode" ? target : undefined}
                data-iori-action={marker}
              >
                <Icon className="size-4" aria-hidden="true" />
                {showButtonNames && label}
              </Button>
            );
          })}
        </div>
        {visible && (
          <KeyBandMenu
            actions={actions}
            onOpenKeyboardSettings={onOpenKeyboardSettings}
            pasteNotice={pasteNotice}
            t={t}
          />
        )}
      </div>
      {!live && (
        <Sheet
          open={expanded}
          onOpenChange={(open) => {
            const input = field.current;
            if (open && input)
              selection.current =
                document.activeElement === input
                  ? draftSelection(input)
                  : [input.value.length, input.value.length];
            setExpanded(open);
          }}
        >
          <div className="flex min-h-0 items-end gap-1.5 border-t border-border bg-background px-2 py-1.5 [@media(max-height:499px)]:py-0.5">
            <Textarea
              ref={bindField}
              rows={1}
              className="max-h-[min(100%,calc(5lh+1rem+2px),calc(var(--iori-safe-height)*0.28))] min-h-[40px] min-w-0 flex-1 field-sizing-fixed resize-none overflow-y-auto rounded-md border border-input bg-card px-2.5 py-2 text-[1rem] leading-5 text-foreground [@media(max-height:499px)]:max-h-[min(100%,calc(2lh+1rem+2px))]"
              value={batchText}
              onChange={(event) => onBatchText(event.target.value)}
              onBlur={onBatchBlur}
              placeholder={inputPlaceholder}
              aria-label={inputPlaceholder}
              data-iori-field="terminal-batch-input"
            />
            <SheetTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-10 min-h-[40px] min-w-[40px] shrink-0"
                onMouseDown={(event) => event.preventDefault()}
                aria-label={t("Expand input")}
                data-iori-action="terminal-batch-expand"
              >
                <Maximize2 />
              </Button>
            </SheetTrigger>
            {!expanded && undoButton}
            {sendButton}
          </div>
          <SheetContent
            side="bottom"
            className="terminal-expanded-sheet gap-3 p-3"
            showCloseButton={false}
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              if (expandedField.current)
                focusDraft(expandedField.current, selection.current);
            }}
            onCloseAutoFocus={(event) => {
              onBatchBlur();
              event.preventDefault();
              if (restoreFocus.current && field.current)
                focusDraft(field.current, selection.current);
              restoreFocus.current = false;
            }}
          >
            <div className="flex shrink-0 items-center gap-1">
              <SheetTitle className="mr-auto">{t("Input")}</SheetTitle>
              {onOpenSnippets && (
                <Button
                  type="button"
                  variant="ghost"
                  size="touch"
                  disabled={snippetsDisabled}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={onOpenSnippets}
                >
                  <Bookmark aria-hidden="true" />
                  {t("Snippets")}
                </Button>
              )}
              <SheetClose asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-10 min-h-[40px] min-w-[40px] shrink-0"
                  onMouseDown={(event) => event.preventDefault()}
                  aria-label={t("Close")}
                  data-iori-action="terminal-batch-collapse"
                >
                  <X />
                </Button>
              </SheetClose>
            </div>
            <Textarea
              ref={bindExpandedField}
              className="min-h-0 flex-1 field-sizing-fixed resize-none overflow-y-auto text-[1rem] leading-normal"
              value={batchText}
              onChange={(event) => onBatchText(event.target.value)}
              onFocus={() => {
                restoreFocus.current = true;
              }}
              onBlur={() => {
                if (expanded) restoreFocus.current = false;
                onBatchBlur();
              }}
              placeholder={inputPlaceholder}
              aria-label={inputPlaceholder}
              data-iori-field="terminal-expanded-input"
            />
            {pasteNotice}
            <div className="flex shrink-0 items-center justify-end">
              {undoButton}
              {sendButton}
            </div>
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

function KeyBandMenu({
  actions,
  onOpenKeyboardSettings,
  pasteNotice,
  t,
}: Pick<Props, "onOpenKeyboardSettings" | "pasteNotice" | "t"> & {
  actions: Record<TerminalAccessoryActionId, BandAction>;
}) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-touch"
          className="h-10 rounded-none border-0 border-l border-border"
          aria-label={t("More actions")}
          data-iori-action="terminal-key-band-more"
          onMouseDown={(event) => event.preventDefault()}
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        aria-describedby={undefined}
      >
        <div className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-1">
          <SheetTitle className="mr-auto">{t("More actions")}</SheetTitle>
          {onOpenKeyboardSettings && (
            <SheetClose asChild>
              <Button
                variant="ghost"
                size="icon-touch"
                aria-label={t("Settings")}
                onClick={onOpenKeyboardSettings}
              >
                <Settings aria-hidden="true" />
              </Button>
            </SheetClose>
          )}
          <SheetClose asChild>
            <Button variant="ghost" size="icon-touch" aria-label={t("Close")}>
              <X aria-hidden="true" />
            </Button>
          </SheetClose>
        </div>
        <div className="min-h-0 overflow-y-auto p-2">
          {TERMINAL_ACCESSORY_ACTION_IDS.map((id) => {
            const { Icon, label, target, disabled, onClick } = actions[id];
            return (
              <SheetClose key={id} asChild>
                <Button
                  variant="ghost"
                  size="touch"
                  className="w-full justify-start px-3 py-2 text-left whitespace-normal"
                  disabled={disabled}
                  onClick={onClick}
                >
                  <Icon aria-hidden="true" />
                  <span>{label}</span>
                  {target && (
                    <>
                      <ArrowRight
                        aria-hidden="true"
                        className="size-3.5 text-muted-foreground"
                      />
                      <span className="text-muted-foreground">{target}</span>
                    </>
                  )}
                </Button>
              </SheetClose>
            );
          })}
          {pasteNotice}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function AccessoryButton({
  accessory,
  swipeKey,
  pressed,
  disabled,
  onKey,
  t,
}: {
  accessory: TerminalAccessoryKey;
  swipeKey?: TerminalAccessoryKey;
  pressed?: boolean;
  disabled: boolean;
  onKey: (key: TerminalAccessoryKey) => void;
  t: (key: string) => string;
}) {
  const start = useRef<{ x: number; y: number; top: number } | null>(null);
  const suppressClick = useRef(false);
  const resetSuppressFrame = useRef<number | undefined>(undefined);
  const [swiping, setSwiping] = useState(false);

  const clearResetFrame = () => {
    if (resetSuppressFrame.current !== undefined) {
      cancelAnimationFrame(resetSuppressFrame.current);
      resetSuppressFrame.current = undefined;
    }
  };

  useEffect(() => clearResetFrame, []);

  const isSwipe = (x: number, y: number) => {
    const from = start.current;
    // Like Termux's popup, crossing the key's upper edge selects its alternate.
    // Horizontal movement stays with the browser's pan-x scrolling.
    return Boolean(
      from && swipeKey && y < from.top && from.y - y > Math.abs(x - from.x),
    );
  };
  return (
    <Button
      type="button"
      variant={pressed || swiping ? "secondary" : "ghost"}
      size="sm"
      className={cn(
        toolbarButtonClass,
        swipeKey && "flex-col gap-0 py-0.5 leading-[1.1]",
      )}
      data-iori-key={accessory.id}
      aria-label={
        accessory.literalLabel ??
        t(accessory.accessibilityLabel ?? accessory.label)
      }
      aria-description={
        swipeKey
          ? `${t("Swipe up")}: ${swipeKey.literalLabel ?? t(swipeKey.accessibilityLabel ?? swipeKey.label)}`
          : undefined
      }
      aria-pressed={pressed}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        clearResetFrame();
        suppressClick.current = false;
        start.current = {
          x: event.clientX,
          y: event.clientY,
          top: event.currentTarget.getBoundingClientRect().top,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) =>
        setSwiping(isSwipe(event.clientX, event.clientY))
      }
      onPointerUp={(event) => {
        if (isSwipe(event.clientX, event.clientY) && swipeKey) {
          suppressClick.current = true;
          clearResetFrame();
          resetSuppressFrame.current = requestAnimationFrame(() => {
            resetSuppressFrame.current = undefined;
            suppressClick.current = false;
          });
          onKey(swipeKey);
        }
        start.current = null;
        setSwiping(false);
      }}
      onPointerCancel={() => {
        clearResetFrame();
        suppressClick.current = false;
        start.current = null;
        setSwiping(false);
      }}
      onClick={() => {
        if (suppressClick.current) {
          suppressClick.current = false;
          clearResetFrame();
          return;
        }
        onKey(accessory);
      }}
    >
      {swipeKey && (
        <span
          className="text-[0.625rem] leading-none text-muted-foreground"
          aria-hidden="true"
        >
          {swipeKey.label}
        </span>
      )}
      <span>{accessory.label}</span>
    </Button>
  );
}
