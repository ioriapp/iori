/** "1.2 MB" style sizes. */
export function formatBytes(bytes: number, locale = "en"): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toLocaleString(locale, { maximumFractionDigits: digits })} ${units[unit]}`;
}

export function formatDate(time: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(time));
}

export function formatDetailedDate(time: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeStyle: "medium",
  }).format(time);
}

export function formatShortcut(keys: string): string {
  if (globalThis.window?.matchMedia?.("(pointer: coarse)").matches) return "";
  if (!/Mac/i.test(globalThis.navigator?.platform ?? "")) return keys;
  return keys
    .replace("Ctrl+", "⌘")
    .replace("Alt+", "⌥")
    .replace("Shift+", "⇧")
    .replace("Enter", "↩");
}

export function shortcutTitle(
  t: (key: string) => string,
  label: string,
  keys: string,
) {
  const shortcut = formatShortcut(keys);
  return shortcut
    ? t("{label} ({shortcut})")
        .replace("{label}", label)
        .replace("{shortcut}", shortcut)
    : label;
}
