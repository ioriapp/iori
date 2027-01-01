import { posix } from "node:path";

const maxLines = 200;

// Only real product screens and feature modules count. Shared components,
// hooks and utilities are the material a fake screen would be built from.
const excludedPaths = [
  "catalog/",
  "components/",
  "hooks/",
  "lib/",
  "assets/",
  "i18n.ts",
  "index.css",
];

function normalizePath(path) {
  return path.replaceAll("\\", "/");
}

function clientSourceRoot(filename) {
  const path = normalizePath(filename);
  const marker = "/apps/client/src/";
  const index = path.indexOf(marker);
  if (index >= 0) return `${path.slice(0, index)}/apps/client/src`;
  if (path.startsWith("apps/client/src/")) return "apps/client/src";
  return undefined;
}

function lineCount(text) {
  if (text === "") return 0;
  const lines = text.split(/\r\n|[\r\n\u2028\u2029]/u);
  if (lines.at(-1) === "") lines.pop();
  return lines.length;
}

function isExcluded(insidePath) {
  return excludedPaths.some((excluded) =>
    excluded.endsWith("/")
      ? insidePath.startsWith(excluded)
      : insidePath === excluded || insidePath.startsWith(`${excluded}/`),
  );
}

function isValueImport(node) {
  if (node.importKind === "type") return false;
  if (node.specifiers.length === 0) return true;
  return node.specifiers.some(
    (specifier) =>
      specifier.type !== "ImportSpecifier" || specifier.importKind !== "type",
  );
}

function resolvesToProductModule(filename, root, specifier) {
  const clean = specifier.split(/[?#]/u)[0];
  let resolved;
  if (clean.startsWith(".")) {
    resolved = posix.normalize(
      posix.join(posix.dirname(normalizePath(filename)), clean),
    );
  } else if (clean.startsWith("@/")) {
    resolved = posix.normalize(posix.join(root, clean.slice(2)));
  } else {
    return false;
  }
  const prefix = `${root}/`;
  if (!resolved.startsWith(prefix)) return false;
  const insidePath = resolved.slice(prefix.length);
  return !isExcluded(insidePath);
}

export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      missingProductImport:
        "catalog/ は単体部品の表示確認専用です。画面全体の比較用モックアップや仮画面を catalog/ 内で自作しないでください（既存画面の事前比較は作業ツリーの実 Client と検証用 Host で実画面スクリーンショットを比較します）。docs/design/ui-catalog.md を参照してください。",
      tooLarge:
        "catalog/ のファイルは単体部品へデータを渡す 200 行以下の薄い確認ハーネスに限定してください（現在 {{lines}} 行）。画面全体のモックアップを catalog/ 内に作らないでください。docs/design/ui-catalog.md を参照してください。",
    },
  },
  create(context) {
    const root = clientSourceRoot(context.filename);
    const lines = lineCount(context.sourceCode.text);
    let hasProductImport = false;
    return {
      ImportDeclaration(node) {
        if (!root || !isValueImport(node)) return;
        if (
          node.source.type === "Literal" &&
          typeof node.source.value === "string" &&
          resolvesToProductModule(context.filename, root, node.source.value)
        )
          hasProductImport = true;
      },
      "Program:exit"(node) {
        if (root && !hasProductImport)
          context.report({ node, messageId: "missingProductImport" });
        if (lines > maxLines)
          context.report({
            node,
            messageId: "tooLarge",
            data: { lines: String(lines) },
          });
      },
    };
  },
};
