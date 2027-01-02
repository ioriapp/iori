// Collect literal classes and calls that supply a complete button frame.
// Leave shared constants and conditions (including string comparisons) alone.
function classParts(node) {
  if (!node) return [];
  switch (node.type) {
    case "JSXExpressionContainer":
    case "TSAsExpression":
      return classParts(node.expression);
    case "Literal":
      return typeof node.value === "string" ? node.value.split(/\s+/) : [];
    case "TemplateLiteral":
      return [
        ...node.quasis.flatMap((part) => part.value.raw.split(/\s+/)),
        ...node.expressions.flatMap(classParts),
      ];
    case "ConditionalExpression":
      return [...classParts(node.consequent), ...classParts(node.alternate)];
    case "LogicalExpression":
      return node.operator === "&&"
        ? classParts(node.right)
        : [...classParts(node.left), ...classParts(node.right)];
    case "ArrayExpression":
      return node.elements.flatMap(classParts);
    case "ObjectExpression":
      return node.properties.flatMap((property) => classParts(property.key));
    case "CallExpression":
      if (["toggleVariants", "buttonVariants"].includes(node.callee.name))
        return [node];
      return node.arguments.flatMap(classParts);
    default:
      return [];
  }
}

function isItemChild(element) {
  let parent = element.parent;
  while (
    [
      "JSXExpressionContainer",
      "ConditionalExpression",
      "LogicalExpression",
      "JSXFragment",
    ].includes(parent.type)
  ) {
    parent = parent.parent;
  }
  return (
    parent.type === "JSXElement" &&
    parent.openingElement.name.name === "ItemButton"
  );
}

function hasFrame(parts) {
  return (
    parts.some((part) => part.type === "CallExpression") ||
    (parts.some((part) => /^!?border(?:-[1-9]\d*)?!?$/.test(part)) &&
      parts.some((part) => /^!?rounded(?:-(?!none!?$).+)?!?$/.test(part)))
  );
}

// Tailwind spacing 10 = 2.5rem. Keep small controls and content-driven
// heights such as h-auto, and leave pseudo-element hit areas alone.
function largeHeight(token) {
  const match =
    /(?:^|:)!?(?:min-h|h|size)-(touch(?:-lg)?|\d+(?:\.\d+)?|\[(\d+(?:\.\d+)?)(px|rem)\])!?$/.exec(
      token,
    );
  if (!match || /(?:^|:)(?:before|after):/.test(token)) return false;
  const [, size, value, unit] = match;
  if (unit) return Number(value) >= (unit === "px" ? 40 : 2.5);
  return size.startsWith("touch") || Number(size) >= 10;
}

function attribute(element, name) {
  return element.attributes.find((attr) => attr.name?.name === name);
}

// Ignore interaction-only and descendant styles; they do not draw the button's
// resting frame. Single-edge borders are list separators, not frames.
function drawsFrame(token) {
  if (typeof token !== "string" || /\[&|\*:/.test(token)) return false;
  if (/(?:^|:)(?:hover|focus|focus-visible|active|before|after):/.test(token))
    return false;
  const utility = token.split(":").at(-1).replace(/^!|!$/g, "");
  if (/^bg-(?:sidebar-)?primary(?:\/\d+)?$/.test(utility)) return true;
  return (
    /^border(?:-|$)/.test(utility) &&
    !/^border-(?:transparent|0|none|[trblxyse](?:-.+)?)$/.test(utility)
  );
}

function fixedHeightControl(element, parts) {
  const name = element.name.name;
  if (name === "ToggleGroupItem" || name === "Toggle") return true;
  if (name !== "Button") return false;
  const variant = attribute(element, "variant");
  if (!variant) return true;
  const variants = classParts(variant.value);
  if (
    variants.some((value) =>
      ["default", "outline", "secondary", "destructive"].includes(value),
    )
  )
    return true;
  if (!variants.includes("ghost")) return false;
  return (
    parts.some(drawsFrame) ||
    (Boolean(attribute(element, "aria-pressed")) &&
      classParts(attribute(element, "size")?.value).some((value) =>
        ["xs", "icon-xs"].includes(value),
      ) &&
      !parts.includes("cursor-grab"))
  );
}

export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      frame:
        "ItemButton やその直下にボタンの枠を作らず、枠が必要な操作には Button を使ってください。",
      descendant:
        "親要素の {{token}} でボタンの高さを一括指定せず、各ボタンのタップ領域を使ってください。",
      height:
        "{{token}} でボタンの枠を広げず、Button の透明な余白でタップ領域を確保してください。",
    },
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.name !== "className") return;
        const element = node.parent;
        const parts = classParts(node.value);
        if (
          (element.name.name === "ItemButton" || isItemChild(element.parent)) &&
          hasFrame(parts)
        ) {
          context.report({ node, messageId: "frame" });
        }
        for (const token of parts) {
          if (typeof token !== "string" || !largeHeight(token)) continue;
          if (
            /\[&[_>](?:button|\[data-slot=['"]?button['"]?\])\]:/.test(token)
          ) {
            context.report({ node, messageId: "descendant", data: { token } });
          } else if (
            fixedHeightControl(element, parts) &&
            !token.includes("[&") &&
            !token.includes("*:")
          ) {
            context.report({ node, messageId: "height", data: { token } });
          }
        }
      },
    };
  },
};
