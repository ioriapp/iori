import {
  buildTerminalShortcutKey,
  TERMINAL_ACCESSORY_KEYS,
  type TerminalAccessoryKey,
  type TerminalShortcutModifier,
} from "./terminal-accessory-keys.ts";

export const TERMINAL_ACCESSORY_ACTION_IDS = [
  "action:inputMode",
  "action:widthMode",
  "action:paste",
  "action:snippets",
  "action:image",
] as const;

export type TerminalAccessoryActionId =
  (typeof TERMINAL_ACCESSORY_ACTION_IDS)[number];

export function isTerminalAccessoryActionId(
  id: string,
): id is TerminalAccessoryActionId {
  return TERMINAL_ACCESSORY_ACTION_IDS.some((action) => action === id);
}

/** A key the user added to the band: a modifier combination or a fixed text. */
export type TerminalCustomKey =
  | {
      id: string;
      kind: "shortcut";
      key: string;
      modifiers: TerminalShortcutModifier[];
    }
  | { id: string; kind: "text"; text: string; enter: boolean };

/**
 * Actions and keys share one order and one visibility list.
 * Added keys are kept in customKeys.
 */
export type TerminalAccessoryLayout = {
  showButtonNames: boolean;
  orderedIds: string[];
  visibleIds: string[];
  customKeys: TerminalCustomKey[];
  swipeUp: Record<string, string | null>;
};

const MODIFIERS: TerminalShortcutModifier[] = ["ctrl", "alt", "shift"];

export function getDefaultTerminalAccessoryLayout(): TerminalAccessoryLayout {
  return {
    showButtonNames: false,
    orderedIds: [
      ...TERMINAL_ACCESSORY_ACTION_IDS,
      ...TERMINAL_ACCESSORY_KEYS.map((key) => key.id),
    ],
    visibleIds: [
      ...TERMINAL_ACCESSORY_ACTION_IDS,
      ...TERMINAL_ACCESSORY_KEYS.filter((key) => !key.defaultHidden).map(
        (key) => key.id,
      ),
    ],
    customKeys: [],
    swipeUp: {
      arrowUp: "pageUp",
      arrowDown: "pageDown",
      arrowLeft: "home",
      arrowRight: "end",
    },
  };
}

/** Builds the key the band sends for an added key, or undefined if unusable. */
export function customAccessoryKey(
  key: TerminalCustomKey,
): TerminalAccessoryKey | undefined {
  if (key.kind === "shortcut") {
    const built = buildTerminalShortcutKey({
      key: key.key,
      modifiers: key.modifiers,
    });
    return built
      ? {
          id: key.id,
          ...built,
          shortcut: { key: key.key, modifiers: key.modifiers },
        }
      : undefined;
  }
  if (!key.text) return undefined;
  const label = [...key.text].slice(0, 12).join("");
  return {
    id: key.id,
    label: key.enter ? `${label} ↵` : label,
    bytes: key.enter ? `${key.text}\r` : key.text,
    literalLabel: key.text,
  };
}

function readCustomKey(value: unknown): TerminalCustomKey | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.id !== "string" || !candidate.id) return undefined;
  if (candidate.kind === "shortcut") {
    if (
      typeof candidate.key !== "string" ||
      !Array.isArray(candidate.modifiers)
    )
      return undefined;
    const modifiers = MODIFIERS.filter((modifier) =>
      (candidate.modifiers as unknown[]).includes(modifier),
    );
    const key: TerminalCustomKey = {
      id: candidate.id,
      kind: "shortcut",
      key: candidate.key,
      modifiers,
    };
    return customAccessoryKey(key) ? key : undefined;
  }
  if (candidate.kind === "text") {
    if (typeof candidate.text !== "string" || !candidate.text) return undefined;
    return {
      id: candidate.id,
      kind: "text",
      text: candidate.text,
      enter: candidate.enter === true,
    };
  }
  return undefined;
}

// Saved preferences are read leniently: unknown keys are dropped and missing
// built-in keys return at the end, so a saved band never blocks the band.
export function normalizeTerminalAccessoryLayout(
  value: unknown,
): TerminalAccessoryLayout {
  const fallback = getDefaultTerminalAccessoryLayout();
  if (!value || typeof value !== "object") return fallback;
  const candidate = value as Record<string, unknown>;
  const customKeys = Array.isArray(candidate.customKeys)
    ? candidate.customKeys.flatMap((item) => {
        const key = readCustomKey(item);
        return key ? [key] : [];
      })
    : [];
  const known = new Set([
    ...fallback.orderedIds,
    ...customKeys.map((key) => key.id),
  ]);
  const saved = Array.isArray(candidate.orderedIds)
    ? candidate.orderedIds.filter((id): id is string => typeof id === "string")
    : [];
  // Older layouts only stored keys. Their actions were always visible first.
  const prefix = saved.some((id) => id.startsWith("action:"))
    ? []
    : TERMINAL_ACCESSORY_ACTION_IDS;
  const ordered = [
    ...new Set([...prefix, ...saved.filter((id) => known.has(id)), ...known]),
  ];
  const visible = Array.isArray(candidate.visibleIds)
    ? new Set([...prefix, ...candidate.visibleIds])
    : new Set(ordered);
  return {
    showButtonNames: candidate.showButtonNames === true,
    orderedIds: ordered,
    visibleIds: ordered.filter((id) => visible.has(id)),
    customKeys,
    swipeUp: {
      ...fallback.swipeUp,
      ...(candidate.swipeUp as TerminalAccessoryLayout["swipeUp"] | undefined),
    },
  };
}

type TerminalAccessoryBandItem =
  | { kind: "action"; id: TerminalAccessoryActionId; visible: boolean }
  | {
      kind: "key";
      id: string;
      key: TerminalAccessoryKey;
      visible: boolean;
      custom: boolean;
    };

export function terminalAccessoryBandItems(layout: TerminalAccessoryLayout) {
  const builtIn = new Map(TERMINAL_ACCESSORY_KEYS.map((key) => [key.id, key]));
  const custom = new Map(layout.customKeys.map((key) => [key.id, key]));
  const visible = new Set(layout.visibleIds);
  return layout.orderedIds.flatMap<TerminalAccessoryBandItem>((id) => {
    if (isTerminalAccessoryActionId(id))
      return [{ kind: "action", id, visible: visible.has(id) }];
    const added = custom.get(id);
    const key = added ? customAccessoryKey(added) : builtIn.get(id);
    return key
      ? [
          {
            kind: "key",
            id,
            key,
            visible: visible.has(id),
            custom: Boolean(added),
          },
        ]
      : [];
  });
}

/** Only sendable keys can be assigned to upward swipes. */
export function terminalAccessoryEntries(layout: TerminalAccessoryLayout) {
  return terminalAccessoryBandItems(layout).flatMap((entry) =>
    entry.kind === "key"
      ? [{ key: entry.key, visible: entry.visible, custom: entry.custom }]
      : [],
  );
}

export function getVisibleTerminalAccessoryKeys(
  layout: TerminalAccessoryLayout,
) {
  return terminalAccessoryEntries(layout).flatMap((entry) =>
    entry.visible ? [entry.key] : [],
  );
}
