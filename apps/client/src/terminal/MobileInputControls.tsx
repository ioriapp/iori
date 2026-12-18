import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
  type ReactNode,
} from "react";
import { cn } from "cn";
import {
  Activity,
  Clipboard,
  Image,
  Maximize2,
  Monitor,
  Send,
  Smartphone,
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

import type {
  TerminalAccessoryKey,
  TerminalShortcutModifier,
} from "./terminal-accessory-keys.ts";

export type MobileInputHandle = {
  paste: (text: string) => void;
  isDraft: (target: EventTarget) => boolean;
};

type Props = {
  handle: Ref<MobileInputHandle>;
  visible: boolean;
  /** The pane owns this so Android back closes it before leaving the View. */
  expanded: boolean;
  setExpanded: (value: boolean) => void;
  keys: TerminalAccessoryKey[];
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
  onKey: (key: TerminalAccessoryKey) => void;
  t: (key: string) => string;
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
  Object.assign(mirror.style, {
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
  const bottom = top + parseFloat(getComputedStyle(textarea).lineHeight);
  mirror.remove();
  if (top < textarea.scrollTop) textarea.scrollTop = top;
  else if (bottom > textarea.scrollTop + textarea.clientHeight)
    textarea.scrollTop = bottom - textarea.clientHeight;
}

function observeDraftSize(
  textarea: HTMLTextAreaElement,
  resizeField?: () => void,
) {
  let width = textarea.clientWidth;
  let height = textarea.clientHeight;
  const observer = new ResizeObserver(() => {
    if (textarea.clientWidth !== width) {
      width = textarea.clientWidth;
      resizeField?.();
    }
    // The keyboard can shrink the field after the browser revealed the caret.
    if (textarea.clientHeight < height) revealDraftCaret(textarea);
    height = textarea.clientHeight;
  });
  observer.observe(textarea);
  return () => observer.disconnect();
}

export function MobileInputControls({
  handle,
  visible,
  expanded,
  setExpanded,
  keys,
  swipeKeys,
  modifiers,
  attachInput,
  showButtonNames,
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
  onKey,
  t,
}: Props) {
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
  useImperativeHandle(handle, () => ({
    isDraft(target) {
      return target === field.current || target === expandedField.current;
    },
    paste(text) {
      const textarea = expandedField.current ?? field.current;
      if (!textarea) return;
      textarea.setRangeText(
        text,
        textarea.selectionStart,
        textarea.selectionEnd,
        "end",
      );
      onBatchText(textarea.value);
    },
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
    textarea.style.height = `${height}px`;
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
  }, [visible, keys]);
  const send = () => {
    if (!onBatchSend()) return;
    if (expanded) restoreFocus.current = true;
    setExpanded(false);
  };
  const inputPlaceholder = isCli ? t("Type a message…") : t("Type a command…");
  const sendButton = (
    <Button
      type="button"
      variant="secondary"
      size="icon-sm"
      className="size-10 min-h-[40px] min-w-[40px] shrink-0"
      onPointerDown={(event) => event.preventDefault()}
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
          <Button
            variant={live ? "secondary" : "ghost"}
            size={showButtonNames ? "sm" : "icon-sm"}
            className={toolbarButtonClass}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onLive(!live)}
            aria-pressed={live}
            aria-label={
              live ? t("Switch to batch input") : t("Switch to live input")
            }
            title={
              live ? t("Switch to batch input") : t("Switch to live input")
            }
            data-iori-action={
              live ? "terminal-input-live" : "terminal-input-batch"
            }
          >
            <Activity aria-hidden="true" />
            {showButtonNames && t(live ? "Live" : "Batch")}
          </Button>
          <Button
            variant="ghost"
            size={showButtonNames ? "sm" : "icon-sm"}
            className={toolbarButtonClass}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onWidth(!desktopWidth)}
            aria-label={desktopWidth ? t("Device width") : t("Desktop width")}
            aria-pressed={desktopWidth}
            data-iori-action="terminal-width-toggle"
          >
            {desktopWidth ? <Monitor /> : <Smartphone />}
            {showButtonNames && t(desktopWidth ? "Desktop" : "Phone")}
          </Button>
          <Button
            variant="ghost"
            size={showButtonNames ? "sm" : "icon-sm"}
            className={toolbarButtonClass}
            onPointerDown={(event) => event.preventDefault()}
            onClick={onPaste}
            disabled={pasteDisabled}
            aria-label={t("Paste")}
            data-iori-action="terminal-paste"
          >
            <Clipboard />
            {showButtonNames && t("Paste")}
          </Button>
          <Button
            variant="ghost"
            size={showButtonNames ? "sm" : "icon-sm"}
            className={toolbarButtonClass}
            onPointerDown={(event) => event.preventDefault()}
            onClick={onImages}
            disabled={imagesDisabled}
            aria-label={t("Image")}
            data-iori-action="terminal-images"
          >
            <Image />
            {showButtonNames && t("Image")}
          </Button>
          {keys.map((key) => (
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
          ))}
        </div>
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
                onPointerDown={(event) => event.preventDefault()}
                aria-label={t("Expand input")}
                data-iori-action="terminal-batch-expand"
              >
                <Maximize2 />
              </Button>
            </SheetTrigger>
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
            <div className="flex shrink-0 items-center justify-between">
              <SheetTitle>{t("Input")}</SheetTitle>
              <SheetClose asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-10 min-h-[40px] min-w-[40px] shrink-0"
                  onPointerDown={(event) => event.preventDefault()}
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
              {sendButton}
            </div>
          </SheetContent>
        </Sheet>
      )}
    </div>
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
      onPointerDown={(event) => {
        event.preventDefault();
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
