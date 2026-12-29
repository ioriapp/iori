import { relative, resolve } from "node:path";

// A class can be passed through a helper, a slot or a component. The JSX tag
// alone cannot establish the size of its subtree. Review new uses at their
// definition and allow only that variant in that component or class constant.
const icons = ["has-data-[icon=inline-start]", "has-data-[icon=inline-end]"];
const localVariants = new Map([
  ["components/ui/badge.tsx#badgeVariants", icons],
  ["components/ui/button.tsx#buttonVariants", icons],
  ["components/ui/toggle.tsx#toggleVariants", icons],
  [
    "components/ui/toggle-group.tsx#ToggleGroupItem",
    icons.map((icon) => `group-data-[spacing=0]/toggle-group:${icon}`),
  ],
  [
    "components/ui/input-group.tsx#InputGroup",
    [
      "has-[>[data-slot=input-group-control]:focus-visible]",
      "has-[>[data-slot][aria-invalid=true]]",
      "dark:has-[>[data-slot][aria-invalid=true]]",
      "has-[>[data-align=block-end]]",
      "has-[>[data-align=block-start]]",
      "has-[>[data-align=inline-end]]",
      "has-[>[data-align=inline-start]]",
      "has-[>textarea]",
    ],
  ],
  [
    "components/ui/input-group.tsx#inputGroupAddonVariants",
    ["has-[>button]", "has-[>kbd]"],
  ],
  ["components/ui/table.tsx#TableRow", ["has-aria-expanded"]],
  ["components/ui/table.tsx#TableHead", ["[&:has([role=checkbox])]"]],
  ["components/ui/table.tsx#TableCell", ["[&:has([role=checkbox])]"]],
  ["components/ui/tooltip.tsx#TooltipContent", ["has-data-[slot=kbd]"]],
  ["components/ui/dialog.tsx#DialogContent", ["has-data-[slot=dialog-body]"]],
  [
    "components/ui/sidebar.tsx#SidebarProvider",
    ["has-[>[data-variant=inset]]"],
  ],
  [
    "components/ui/sidebar.tsx#sidebarMenuButtonVariants",
    ["has-[~[data-sidebar=menu-action]]"],
  ],
  ["components/NavList.tsx#workRowAction", ["has-[~button[data-state=open]]"]],
  ["components/page-layout.tsx#FieldRow", ["max-md:has-[>p]"]],
  [
    "components/flow/FlowDialog.tsx#FlowDialog",
    ["has-[>[data-iori-view=host-progress]]"],
  ],
  [
    "components/flow/Toast.tsx#NoticeStack",
    [
      "has-[>[data-iori-removal-failure=true]]",
      "max-md:has-[>[data-iori-removal-failure=true]]",
    ],
  ],
  ["DockLayout.tsx#DockTabHeader", ["has-[[role=tab]:focus-visible]"]],
  ["files/FileManageDialogs.tsx#FileMoveDialog", ["has-[.reading-virtual]"]],
  [
    "files/FilesPane.tsx#FilesWorkspace",
    [
      "peer-has-[[data-centered=true]]/body",
      "peer-not-has-[[data-iori-part=markdown-rendered]]/body",
      "peer-not-has-[[data-iori-row]]/body",
    ],
  ],
  [
    "issues/IssueMarkdown.tsx#IssueMarkdown",
    ["[&_li:has(>input[type=checkbox])]"],
  ],
  ["teams/editor/ModelReplaceDialog.tsx#SelectionRow", ["has-disabled"]],
]);

export const message =
  "広い範囲の :has() はスクロール中にスタイルの再計算を招きます。状態を属性で表してください。局所的な指定は範囲を確認し、定義元と指定の組を許可してください。";

// Include arbitrary selectors and compound Tailwind variants (not-, group-,
// peer-, named groups, has-data-*, etc.), but not .has-window-chrome.
export function usesHas(text) {
  // Decode CSS escapes in both stylesheets and arbitrary variants.
  if (text.includes("\\"))
    text = text.replace(/\\([\da-f]{1,6})\s?|\\(.)/giu, (_, hex, char) =>
      hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : char,
    );
  return /:\s*has\s*\(|(?:^|[\s:!"'-])has-(?:\[|[^\s:]*:|$)/iu.test(text);
}

export default {
  meta: { type: "problem", schema: [], messages: { broad: message } },
  create(context) {
    const path = relative(
      resolve(import.meta.dirname, "../../../apps/client/src"),
      context.filename,
    ).replaceAll("\\", "/");
    function check(node, text) {
      if (typeof text !== "string" || !usesHas(text)) return;
      const owner = context.sourceCode
        .getAncestors(node)
        .find(
          (ancestor) =>
            ancestor.type === "FunctionDeclaration" ||
            ancestor.type === "VariableDeclarator",
        );
      const variants = localVariants.get(`${path}#${owner?.id?.name}`) ?? [];
      const remaining = text
        .split(/\s+/u)
        .map((token) => {
          const variant = variants.find((candidate) =>
            token.startsWith(candidate + ":"),
          );
          return variant ? token.slice(variant.length) : token;
        })
        .join(" ");
      if (usesHas(remaining)) context.report({ node, messageId: "broad" });
    }
    return {
      Literal(node) {
        check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw);
      },
    };
  },
};
