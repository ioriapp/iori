import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { message, usesHas } from "./eslint-plugin-iori/rules/no-broad-has.mjs";

// Only these sibling overlays, direct dialog children and individual dock tabs
// are known to be local. Match the full selector, including every comma branch.
const localSelectors = new Map([
  [
    "apps/client/src/index.css",
    [
      '#root:has( ~ [data-slot="dialog-overlay"], ~ [data-slot="sheet-overlay"], ~ [data-slot="alert-dialog-overlay"] ) .window-drag-strip',
    ],
  ],
  ["apps/client/src/dock.css", [".iori-dock .dv-tab:has(.dock-empty-tab)"]],
  [
    "apps/client/src/components/ui/dialog-full-screen.css",
    [
      '[data-slot="dialog-content"][role="dialog"]:has( > [data-slot="dialog-header"]:not(.sr-only) )',
      '[data-slot="dialog-content"]:has(> [data-slot="dialog-close"]) > [data-slot="dialog-header"] > [data-slot="dialog-title"]',
    ],
  ],
]);

export function violations(file, css) {
  const local = localSelectors.get(file) ?? [];
  const lines = [];
  // Keep line numbers and ignore delimiters inside strings and comments.
  const source = css.replace(
    /\/\*[^]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\./gu,
    (part) =>
      part.startsWith("/*")
        ? part.replace(/[^\n]/gu, "")
        : part.replace(/[{};]/gu, " "),
  );
  // Inspect nested selectors and Tailwind directives, not declaration values.
  for (const match of source.matchAll(/[^{};]+/gu)) {
    const selector = match[0].trim().replace(/\s+/gu, " ");
    if (
      !selector.startsWith("@") &&
      source[match.index + match[0].length] !== "{"
    )
      continue;
    const text = selector.startsWith("@variant ") ? selector + ":" : selector;
    if (usesHas(text) && !local.includes(selector))
      lines.push(
        source.slice(0, match.index + match[0].search(/\S/u)).split("\n")
          .length,
      );
  }
  return lines;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  for (const file of globSync(["apps/**/*.css", "packages/**/*.css"], {
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/dist-web/**",
      "**/target/**",
      "**/gen/**",
      "**/generated/**",
      "**/.local/**",
    ],
  })) {
    for (const line of violations(
      file.replaceAll("\\", "/"),
      readFileSync(file, "utf8"),
    )) {
      console.error(`${file}:${line}  ${message}`);
      process.exitCode = 1;
    }
  }
}
