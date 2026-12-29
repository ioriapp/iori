import type { Preferences } from "./settings/shared.tsx";

export type FilesAppearance = {
  theme: string;
  uiFontSize: number;
  locale: string;
  // Saved tabs and messages from older clients have no density.
  density?: Preferences["density"];
};

export function readFilesAppearance(
  value: Record<string, unknown>,
): FilesAppearance | undefined {
  const { theme, uiFontSize, locale, density } = value;
  if (
    typeof theme !== "string" ||
    typeof uiFontSize !== "number" ||
    !Number.isFinite(uiFontSize) ||
    typeof locale !== "string"
  )
    return;
  const appearance = { theme, uiFontSize, locale };
  if (density === undefined) return appearance;
  return {
    ...appearance,
    density:
      density === "compact" || density === "comfortable" ? density : "standard",
  };
}
