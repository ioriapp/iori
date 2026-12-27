import { FieldRow, SettingsSection } from "./components/page-layout.tsx";
import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { cn } from "cn";
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  ClipboardPaste,
  GripVertical,
  Image,
  MessageSquareText,
  Smartphone,
  Trash2,
} from "lucide-react";
import { Button } from "./components/ui/button.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Input } from "./components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";
import { Switch } from "./components/ui/switch.tsx";
import { randomUuid } from "./random-uuid.ts";
import {
  normalizeShortcutKeyInput,
  TERMINAL_SHORTCUT_SPECIAL_KEYS,
  type TerminalShortcutModifier,
} from "./terminal/terminal-accessory-keys.ts";
import {
  customAccessoryKey,
  getDefaultTerminalAccessoryLayout,
  terminalAccessoryBandItems,
  type TerminalAccessoryLayout,
  type TerminalCustomKey,
} from "./terminal/terminal-accessory-layout.ts";

const typedKey = "typed";

/** The phone key band: show, hide, reorder, reset, and add or remove keys. */
export function KeyboardSettings({
  t,
  layout,
  onChange,
}: {
  t: (key: string) => string;
  layout: TerminalAccessoryLayout;
  onChange: (layout: TerminalAccessoryLayout) => void;
}) {
  const [keyValue, setKeyValue] = useState("");
  const [specialKey, setSpecialKey] = useState(typedKey);
  const [textValue, setTextValue] = useState("");
  const [modifier, setModifier] = useState<
    Record<TerminalShortcutModifier, boolean>
  >({ ctrl: false, alt: false, shift: false });
  const [sendEnter, setSendEnter] = useState(false);
  const [keyError, setKeyError] = useState("");
  const pendingRow = useRef<PendingRow | null>(null);
  const keyInputRef = useRef<HTMLInputElement>(null);
  const specialKeyRef = useRef<HTMLButtonElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const actions = {
    "action:inputMode": {
      label: `${t("Batch")} / ${t("Live")}`,
      Icon: MessageSquareText,
    },
    "action:widthMode": {
      label: `${t("Phone")} / ${t("Desktop")}`,
      Icon: Smartphone,
    },
    "action:paste": { label: t("Paste"), Icon: ClipboardPaste },
    "action:snippets": { label: t("Snippets"), Icon: Bookmark },
    "action:image": { label: t("Image"), Icon: Image },
  };
  const entries = terminalAccessoryBandItems(layout).map((item) =>
    item.kind === "action"
      ? { ...item, ...actions[item.id] }
      : { ...item, label: item.key.label },
  );
  const swipeTargets = entries.filter((entry) => entry.kind === "key");

  const jumpToAddKey = () => {
    const target =
      specialKey !== typedKey
        ? specialKeyRef.current
        : keyInputRef.current && !keyInputRef.current.disabled
          ? keyInputRef.current
          : textInputRef.current;
    if (!target) return;
    target.scrollIntoView?.({ behavior: "smooth", block: "center" });
    target.focus({ preventScroll: true });
  };

  const reorderKeys = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const from = layout.orderedIds.indexOf(sourceId);
    const to = layout.orderedIds.indexOf(targetId);
    if (from < 0 || to < 0) return;
    const orderedIds = arrayMove(layout.orderedIds, from, to);
    const visible = new Set(layout.visibleIds);
    onChange({
      ...layout,
      orderedIds,
      visibleIds: orderedIds.filter((id) => visible.has(id)),
    });
  };

  const moveKeyBy = (
    index: number,
    delta: -1 | 1,
    button: HTMLButtonElement,
  ) => {
    const source = entries[index];
    const target = entries[index + delta];
    if (!source || !target) return;
    pendingRow.current = { id: source.id, button };
    reorderKeys(source.id, target.id);
  };

  const setVisible = (id: string, visible: boolean) => {
    const shown = new Set(layout.visibleIds);
    if (visible) shown.add(id);
    else shown.delete(id);
    onChange({
      ...layout,
      visibleIds: layout.orderedIds.filter((item) => shown.has(item)),
    });
  };

  const removeKey = (id: string) =>
    onChange({
      ...layout,
      orderedIds: layout.orderedIds.filter((item) => item !== id),
      visibleIds: layout.visibleIds.filter((item) => item !== id),
      customKeys: layout.customKeys.filter((key) => key.id !== id),
      swipeUp: Object.fromEntries(
        Object.entries(layout.swipeUp).map(([source, target]) => [
          source,
          target === id ? null : target,
        ]),
      ),
    });

  const addKey = () => {
    const hasKey = specialKey !== typedKey || keyValue.trim() !== "";
    if (
      hasKey === Boolean(textValue) ||
      (specialKey === typedKey && keyValue.length > 1) ||
      (textValue && !textValue.trim())
    ) {
      setKeyError(t("Enter one key or one text string."));
      return;
    }
    const key =
      specialKey !== typedKey
        ? specialKey
        : normalizeShortcutKeyInput(keyValue);
    const id = `custom-${randomUuid()}`;
    const added: TerminalCustomKey | undefined = textValue
      ? { id, kind: "text", text: textValue, enter: sendEnter }
      : key
        ? {
            id,
            kind: "shortcut",
            key,
            modifiers: (["ctrl", "alt", "shift"] as const).filter(
              (name) => modifier[name],
            ),
          }
        : undefined;
    if (!added || !customAccessoryKey(added)) {
      setKeyError(t("This key cannot be sent to a terminal."));
      return;
    }
    pendingRow.current = { id };
    onChange({
      ...layout,
      orderedIds: [...layout.orderedIds, id],
      visibleIds: [...layout.visibleIds, id],
      customKeys: [...layout.customKeys, added],
    });
    setKeyValue("");
    setSpecialKey(typedKey);
    setTextValue("");
    setModifier({ ctrl: false, alt: false, shift: false });
    setSendEnter(false);
    setKeyError("");
  };

  return (
    <>
      <SettingsSection
        title={t("Key band")}
        className="mobile:[&>.section-heading]:flex-col [&_.page-actions]:max-w-full"
        description={
          <>
            <span className="block">
              {t("Swipe up on a key to send its assigned key.")}
            </span>
            {t("Reset to defaults keeps the keys you added.")}
          </>
        }
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-iori-action="keyboard-jump-add-key"
              onClick={jumpToAddKey}
            >
              {t("Add a key")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              data-iori-action="keyboard-reset"
              onClick={() => {
                // Restore built-in order, visibility and swipes; added keys stay.
                const defaults = getDefaultTerminalAccessoryLayout();
                const ids = defaults.orderedIds;
                const added = layout.customKeys.map((key) => key.id);
                onChange({
                  ...defaults,
                  orderedIds: [...ids, ...added],
                  visibleIds: [...defaults.visibleIds, ...added],
                  customKeys: layout.customKeys,
                });
              }}
            >
              {t("Reset to defaults")}
            </Button>
          </>
        }
        data-iori-view="keyboard-settings"
      >
        <FieldRow label={t("Show button names")}>
          <Switch
            checked={layout.showButtonNames}
            onCheckedChange={(showButtonNames) =>
              onChange({ ...layout, showButtonNames })
            }
            aria-label={t("Show button names")}
            data-iori-field="keyboard-show-button-names"
          />
        </FieldRow>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          autoScroll
          onDragEnd={({ active, over }) => {
            if (over) reorderKeys(String(active.id), String(over.id));
          }}
        >
          <SortableContext
            items={entries}
            strategy={verticalListSortingStrategy}
          >
            <div
              className="section-rows @container/keys"
              role="list"
              aria-label={t("Key band")}
            >
              {entries.map((row, index) => (
                <SortableKeyRow
                  key={row.id}
                  id={row.id}
                  label={row.label}
                  gripTitle={t("Drag to reorder")}
                  pendingRow={pendingRow}
                  onMove={(delta, button) => moveKeyBy(index, delta, button)}
                >
                  {row.kind === "action" ? (
                    <span className="flex min-w-0 flex-1 items-center gap-2 text-sm text-foreground [overflow-wrap:anywhere]">
                      <row.Icon
                        className="size-4 shrink-0"
                        aria-hidden="true"
                      />
                      {row.label}
                    </span>
                  ) : (
                    <code className="min-w-0 flex-1 font-mono text-sm text-foreground [overflow-wrap:anywhere]">
                      {row.label}
                    </code>
                  )}
                  <div className="order-last flex min-w-0 basis-full items-center gap-0.5 @md/keys:order-none @md/keys:basis-auto">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={index === 0}
                      aria-label={`${row.label} ${t("Move up")}`}
                      title={t("Move up")}
                      data-iori-action="keyboard-key-move-up"
                      onClick={(event) =>
                        moveKeyBy(index, -1, event.currentTarget)
                      }
                    >
                      <ArrowUp className="size-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={index === entries.length - 1}
                      aria-label={`${row.label} ${t("Move down")}`}
                      title={t("Move down")}
                      data-iori-action="keyboard-key-move-down"
                      onClick={(event) =>
                        moveKeyBy(index, 1, event.currentTarget)
                      }
                    >
                      <ArrowDown className="size-3.5" aria-hidden="true" />
                    </Button>
                    {row.kind === "key" && !row.custom && (
                      <Select
                        value={layout.swipeUp[row.id] ?? "none"}
                        onValueChange={(value) =>
                          onChange({
                            ...layout,
                            swipeUp: {
                              ...layout.swipeUp,
                              [row.id]: value === "none" ? null : value,
                            },
                          })
                        }
                      >
                        <SelectTrigger
                          size="sm"
                          className="ml-1.5 min-w-0 flex-1 @md/keys:w-24 @md/keys:flex-none"
                          aria-label={`${row.label} ${t("Swipe up")}`}
                          data-iori-swipe-key={row.id}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{t("None")}</SelectItem>
                          {swipeTargets.map((target) => (
                            <SelectItem key={target.id} value={target.id}>
                              {target.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {row.kind === "key" && row.custom && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="ml-auto @md/keys:ml-1.5"
                        aria-label={`${row.label} ${t("Remove")}`}
                        title={t("Remove")}
                        data-iori-action="keyboard-key-remove"
                        onClick={() => removeKey(row.id)}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                  <Switch
                    checked={row.visible}
                    onCheckedChange={(value) => setVisible(row.id, value)}
                    aria-label={t("Show “{key}”").replace(
                      "{key}",
                      () => row.label,
                    )}
                  />
                </SortableKeyRow>
              ))}
            </div>
          </SortableContext>
        </DndContext>
      </SettingsSection>
      <SettingsSection
        title={t("Add a key")}
        description={t(
          "Add either a key or text. For a key, enter one ASCII letter, digit, or symbol, or select a special key. Ctrl, Alt, and Shift apply only to keys. Send Enter applies only to text.",
        )}
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <div className="grid min-w-0 gap-1.5">
            <label
              htmlFor="keyboard-key-value"
              className="text-sm font-medium text-foreground"
            >
              {t("Key")}
            </label>
            <div className="flex min-w-0 gap-2">
              <Input
                ref={keyInputRef}
                id="keyboard-key-value"
                value={keyValue}
                disabled={specialKey !== typedKey}
                autoComplete="off"
                onChange={(event) => {
                  setKeyValue(event.target.value);
                  setKeyError("");
                }}
                placeholder="k"
                data-iori-field="keyboard-key"
              />
              <Select
                value={specialKey}
                onValueChange={(next) => {
                  setSpecialKey(next);
                  setKeyError("");
                }}
              >
                <SelectTrigger
                  ref={specialKeyRef}
                  className="w-36 shrink-0 max-md:w-32"
                  aria-label={t("Special key")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={typedKey}>
                    {t("Typed character")}
                  </SelectItem>
                  {TERMINAL_SHORTCUT_SPECIAL_KEYS.map((special) => (
                    <SelectItem key={special.id} value={special.id}>
                      {special.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div
            className="flex min-h-8 flex-wrap items-center gap-3"
            aria-label={t("Modifiers")}
          >
            {(["ctrl", "alt", "shift"] as const).map((name) => (
              <label
                key={name}
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground whitespace-nowrap"
              >
                <Checkbox
                  checked={modifier[name]}
                  onCheckedChange={(checked) => {
                    setModifier((current) => ({
                      ...current,
                      [name]: checked === true,
                    }));
                    setKeyError("");
                  }}
                />
                {name === "ctrl" ? "Ctrl" : name === "alt" ? "Alt" : "Shift"}
              </label>
            ))}
          </div>
          <div className="grid min-w-0 gap-1.5">
            <label
              htmlFor="keyboard-key-text"
              className="text-sm font-medium text-foreground"
            >
              {t("Text")}
            </label>
            <Input
              ref={textInputRef}
              id="keyboard-key-text"
              value={textValue}
              autoComplete="off"
              onChange={(event) => {
                setTextValue(event.target.value);
                setKeyError("");
              }}
              placeholder="/help"
              data-iori-field="keyboard-text"
            />
          </div>
          <label className="inline-flex min-h-8 items-center gap-1.5 justify-self-start text-xs text-muted-foreground whitespace-nowrap">
            <Checkbox
              checked={sendEnter}
              data-iori-field="keyboard-send-enter"
              onCheckedChange={(checked) => {
                setSendEnter(checked === true);
                setKeyError("");
              }}
            />
            {t("Send Enter")}
          </label>
          {keyError && (
            <span
              className="col-span-full text-xs text-status-failed-text"
              role="alert"
            >
              {keyError}
            </span>
          )}
          <div className="col-span-full flex justify-start">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-iori-action="keyboard-key-add"
              onClick={addKey}
            >
              {t("Add")}
            </Button>
          </div>
        </div>
      </SettingsSection>
    </>
  );
}

type PendingRow = { id: string; button?: HTMLButtonElement };

function SortableKeyRow({
  id,
  label,
  gripTitle,
  pendingRow,
  onMove,
  children,
}: {
  id: string;
  label: string;
  gripTitle: string;
  pendingRow: RefObject<PendingRow | null>;
  onMove: (delta: -1 | 1, button: HTMLButtonElement) => void;
  children: ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    node,
    index,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  const grip = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const pending = pendingRow.current;
    if (pending?.id !== id) return;
    pendingRow.current = null;
    const button = pending.button;
    if (button) {
      (button.disabled ? grip.current : button)?.focus({ preventScroll: true });
    }
    node.current?.scrollIntoView({ block: "nearest" });
  }, [id, index, node, pendingRow]);

  useLayoutEffect(() => {
    if (!isDragging) return;
    // Radix checks defaultPrevented on document capture. Let Escape reach dnd-kit to cancel.
    const keepDialogOpen = (event: KeyboardEvent) => {
      if (event.key === "Escape") event.preventDefault();
    };
    window.addEventListener("keydown", keepDialogOpen, true);
    return () => window.removeEventListener("keydown", keepDialogOpen, true);
  }, [isDragging]);

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "relative flex min-h-10 scroll-my-px flex-wrap items-center gap-2 py-2.5 motion-reduce:transition-none! @md/keys:flex-nowrap",
        isDragging &&
          "z-(--z-sticky) rounded-md bg-popover shadow-md ring-1 ring-border",
      )}
      style={{
        transform: transform ? `translate3d(0,${transform.y}px,0)` : undefined,
        transition,
      }}
      role="listitem"
      data-iori-key-row={id}
      data-iori-dragging={isDragging || undefined}
    >
      <button
        ref={grip}
        type="button"
        className="grid size-10 shrink-0 cursor-grab touch-none place-items-center rounded-md border-0 bg-transparent text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 active:cursor-grabbing"
        {...attributes}
        {...listeners}
        aria-label={`${label} ${gripTitle}`}
        title={gripTitle}
        onKeyDown={(event) => {
          if (
            !isDragging &&
            (event.key === "ArrowUp" || event.key === "ArrowDown")
          ) {
            event.preventDefault();
            onMove(event.key === "ArrowUp" ? -1 : 1, event.currentTarget);
          } else listeners?.onKeyDown?.(event);
        }}
      >
        <GripVertical className="size-3.5" aria-hidden="true" />
      </button>
      {children}
    </div>
  );
}
