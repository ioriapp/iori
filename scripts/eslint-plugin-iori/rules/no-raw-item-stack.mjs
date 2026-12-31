const shared = new Set([
  "FieldRow",
  "PageHeader",
  "NavList",
  "NavListItem",
  "Dialog",
  "DialogContent",
  "AlertDialog",
  "AlertDialogContent",
  "FlowDialog",
  "AsyncState",
]);

function tag(element) {
  const name = element.openingElement.name;
  return name.type === "JSXMemberExpression" ? name.property.name : name.name;
}

function attribute(element, name) {
  return element.openingElement.attributes.find((a) => a.name?.name === name);
}

export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      stack:
        "見出し・説明・操作を縦に並べた項目には FieldRow や NavListItem を使ってください。",
      heading:
        "項目の見出しには strong を直接置かず、FieldRow、SettingsSection、PageHeader を使ってください。",
      link: '操作には Button を使い、variant="link" は説明文や FieldRow の中に置いてください。',
    },
  },
  create(context) {
    const source = context.sourceCode;
    const buttons = new Set(["Button"]);
    function prop(element, name) {
      const value = attribute(element, name)?.value;
      return value ? source.getText(value) : "";
    }
    function itemStack(node) {
      const classes = prop(node, "className");
      if (
        /(?:^|[\s"'`])(?:inline-)?flex(?=[\s"'`]|$)/.test(classes) &&
        !/\bflex-col\b/.test(classes)
      )
        return false;
      const startGrid =
        /\bgrid\b/.test(classes) && /\bjustify-items-start\b/.test(classes);
      // Track the longest matching prefix: heading, description, action.
      // The two branches of a ternary never render as siblings.
      function advance(stage, child) {
        switch (child.type) {
          case "JSXFragment":
            return child.children.reduce(advance, stage);
          case "JSXExpressionContainer":
            return advance(stage, child.expression);
          case "LogicalExpression":
            return Math.max(stage, advance(stage, child.right));
          case "ConditionalExpression":
            return Math.max(
              advance(stage, child.consequent),
              advance(stage, child.alternate),
            );
          case "JSXElement": {
            const name = tag(child);
            if (stage >= 2) return buttons.has(name) ? 3 : stage;
            if (stage === 1 && ["p", "span"].includes(name)) return 2;
            if (/^(strong|h[1-6])$/.test(name)) return 1;
            if (!["div", "span", "p"].includes(name)) return 0;
            const style = prop(child, "className");
            // A monospace value such as an address is not an item title.
            return /\bfont-(?:semibold|bold|heading)\b/.test(style) ||
              (startGrid && !/\bfont-mono\b/.test(style))
              ? 1
              : 0;
          }
          default:
            return stage;
        }
      }
      return node.children.reduce(advance, 0) === 3;
    }
    function inlineLink(node, parents, ancestors) {
      const parent = parents.at(-1);
      if (
        parent &&
        (/["']status["']/.test(prop(parent, "role")) ||
          ["p", "span", "Text"].includes(tag(parent)))
      )
        return true;
      if (
        ancestors.some(
          (a) => a.type === "JSXAttribute" && a.name.name === "description",
        )
      )
        return true;
      const children = node.children.filter(
        (child) => child.type === "JSXElement",
      );
      if (
        attribute(node, "asChild") &&
        children.some((child) => tag(child) === "a")
      )
        return true;
      // File references in review comments and Markdown text are content.
      if (
        parents.some((p) => tag(p) === "article") &&
        children.some((child) => tag(child) === "code")
      )
        return true;
      return !parent && node.parent.type === "CallExpression";
    }
    return {
      ImportSpecifier({ imported, local }) {
        if (imported.name === "Button") buttons.add(local.name);
      },
      JSXElement(node) {
        const name = tag(node);
        const stack =
          ["div", "section", "SimpleFields", "Collapsible"].includes(name) &&
          itemStack(node);
        const link =
          buttons.has(name) && /["'`]link["'`]/.test(prop(node, "variant"));
        if (!stack && !link && name !== "strong" && name !== "a") return;
        const ancestors = source.getAncestors(node);
        const parents = ancestors.filter((n) => n.type === "JSXElement");
        const parent = parents.at(-1);
        const container = parent && tag(parent);
        const report = (messageId) =>
          context.report({ node: node.openingElement.name, messageId });
        if (name === "a") {
          // Markdown links keep the target out of href. External documentation
          // links use a Button asChild so they share the button presentation.
          if (attribute(node, "data-iori-href") && attribute(node, "onKeyDown"))
            return;
          if (buttons.has(container) && attribute(parent, "asChild")) return;
          report("link");
          return;
        }
        if (parents.some((p) => shared.has(tag(p)))) return;
        if (link) {
          if (!inlineLink(node, parents, ancestors)) report("link");
        } else if (name === "strong") {
          if (
            !["p", "span", "Text"].includes(container) &&
            !attribute(node, "className")
          )
            report("heading");
        } else if (!parents.some((p) => tag(p) === "SettingsSection")) {
          report("stack");
        }
      },
    };
  },
};
