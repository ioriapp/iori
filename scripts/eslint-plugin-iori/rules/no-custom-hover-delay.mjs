const primitives = new Set(["Tooltip", "HoverCard", "Popover"]);
const primitivePackage = /^@radix-ui\/react-(?:tooltip|hover-card|popover)$/;
const delayProps = new Set([
  "delayDuration",
  "skipDelayDuration",
  "openDelay",
  "closeDelay",
]);
const hoverEvent = /^on(?:Mouse|Pointer)(?:Enter|Over)(?:Capture)?$/;
const floatingTrigger = /^(?:Popover|Tooltip|HoverCard)Trigger$/;
const floatingName = /^(?:Popover|Tooltip|HoverCard)$/;
const openingSetter =
  /^(?:set\w*(?:open|show|visible|popover|tooltip|hovercard)|onOpen)/i;

const keyName = (node) =>
  node?.type === "Identifier" || node?.type === "JSXIdentifier"
    ? node.name
    : node?.type === "Literal"
      ? node.value
      : undefined;
const propertyName = (node) =>
  node.computed && node.property.type !== "Literal"
    ? undefined
    : keyName(node.property);

export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      primitive:
        "Tooltip・Popover は components/ui/ の共通部品を使ってください。Radix を直接使うと共通の遅延が適用されません。",
      delayProp:
        "{{name}} で遅延を個別に指定しないでください。共通の Tooltip と useHoverPopover が遅延を決めます。",
      hoverTimer:
        "ホバーで開く遅延を setTimeout で作らず、components/ui/popover.tsx の useHoverPopover か共通の Tooltip を使ってください。",
      platformDelay:
        "OS ごとのホバーの遅延は components/ui/popover.tsx だけで定義してください。",
    },
  },
  create(context) {
    const { sourceCode } = context;
    const { visitorKeys } = sourceCode;
    const namespaces = new Set();
    const openStates = new Set();
    const handlers = [];

    const variableOf = (node) => {
      for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(node.name);
        if (variable) return variable;
      }
    };
    const definitionOf = (node) => variableOf(node)?.defs[0]?.node;
    const some = (node, test) =>
      test(node) ||
      (visitorKeys[node.type] ?? []).some((key) =>
        [node[key]].flat().some((child) => child && some(child, test)),
      );
    // Visits the code a handler can run, following functions in this file.
    const reaches = (node, test, seen = new Set()) =>
      some(node, (child) => {
        if (test(child)) return true;
        if (child.type !== "Identifier") return false;
        const definition = definitionOf(child);
        if (!definition || seen.has(definition)) return false;
        const body =
          definition.type === "FunctionDeclaration"
            ? definition
            : definition.type === "VariableDeclarator" &&
                definition.id.type === "Identifier"
              ? definition.init
              : undefined;
        const callback =
          body?.type === "CallExpression" ? body.arguments[0] : body;
        if (!/Function/.test(callback?.type ?? "")) return false;
        seen.add(definition);
        return reaches(callback.body, test, seen);
      });

    const changesOpenState = (node) => {
      if (node.type !== "Identifier") return false;
      if (openingSetter.test(node.name)) return true;
      const definition = definitionOf(node);
      return (
        definition?.type === "VariableDeclarator" &&
        definition.id.type === "ArrayPattern" &&
        definition.id.elements[1]?.name === node.name &&
        openStates.has(variableOf(definition.id.elements[0] ?? node))
      );
    };
    const delaysOpening = (node) =>
      node.type === "CallExpression" &&
      (keyName(node.callee) === "setTimeout" ||
        (node.callee.type === "MemberExpression" &&
          propertyName(node.callee) === "setTimeout")) &&
      node.arguments[0] !== undefined &&
      reaches(node.arguments[0], changesOpenState);

    const elementMatches = ({ name }, direct, member) =>
      name.type === "JSXMemberExpression"
        ? name.property.name === "Trigger" && member.test(keyName(name.object))
        : direct.test(name.name);
    const insideTrigger = (attribute) => {
      for (let node = attribute.parent; node; node = node.parent) {
        const opening = node.type === "JSXElement" ? node.openingElement : node;
        if (
          opening.type === "JSXOpeningElement" &&
          elementMatches(opening, floatingTrigger, floatingName)
        )
          return true;
      }
      return false;
    };

    const isPrimitiveSource = (source) =>
      typeof source?.value === "string" && primitivePackage.test(source.value);
    const reportPrimitive = (node) =>
      context.report({ node, messageId: "primitive" });
    const isNamespace = (node) =>
      (node?.type === "Identifier" || node?.type === "JSXIdentifier") &&
      namespaces.has(variableOf(node));
    const reportDelayObject = (node) => {
      const object =
        node.type === "Identifier" ? definitionOf(node)?.init : node;
      if (object?.type !== "ObjectExpression") return;
      for (const property of object.properties) {
        const name = keyName(property.key);
        if (delayProps.has(name))
          context.report({
            node: property,
            messageId: "delayProp",
            data: { name },
          });
      }
    };
    const checkModule = (node) => {
      if (isPrimitiveSource(node.source) || node.source?.value === "radix-ui")
        reportPrimitive(node);
    };
    const testsMac = (node) =>
      some(node, (child) => {
        if (child.type === "Identifier") {
          const init = definitionOf(child)?.init;
          return Boolean(init && init !== node && isMacTest(init));
        }
        return false;
      }) || isMacTest(node);
    const isMacTest = (node) => {
      const text = sourceCode.getText(node);
      return /\bnavigator\b/.test(text) && /mac/i.test(text);
    };

    return {
      ImportDeclaration(node) {
        // Types cannot render a component.
        if (node.importKind === "type") return;
        const direct = isPrimitiveSource(node.source);
        if (!direct && node.source.value !== "radix-ui") return;
        if (direct && !node.specifiers.length) reportPrimitive(node);
        for (const specifier of node.specifiers) {
          if (specifier.importKind === "type") continue;
          if (direct) reportPrimitive(specifier);
          else if (specifier.type !== "ImportSpecifier")
            namespaces.add(sourceCode.getDeclaredVariables(specifier)[0]);
          else if (primitives.has(keyName(specifier.imported)))
            reportPrimitive(specifier);
        }
      },
      ImportExpression: checkModule,
      ExportAllDeclaration(node) {
        if (node.exportKind !== "type") checkModule(node);
      },
      ExportNamedDeclaration(node) {
        if (node.exportKind === "type") return;
        if (isPrimitiveSource(node.source)) reportPrimitive(node);
        else if (node.source?.value === "radix-ui")
          for (const specifier of node.specifiers)
            if (
              specifier.exportKind !== "type" &&
              primitives.has(keyName(specifier.local))
            )
              reportPrimitive(specifier);
      },
      MemberExpression(node) {
        if (isNamespace(node.object) && primitives.has(propertyName(node)))
          reportPrimitive(node);
      },
      JSXMemberExpression(node) {
        let parent = node.parent;
        while (parent.type === "JSXMemberExpression") parent = parent.parent;
        if (
          parent.type !== "JSXClosingElement" &&
          isNamespace(node.object) &&
          primitives.has(node.property.name)
        )
          reportPrimitive(node);
      },
      VariableDeclarator({ id, init }) {
        if (id.type !== "ObjectPattern" || !isNamespace(init)) return;
        for (const property of id.properties)
          if (primitives.has(keyName(property.key))) reportPrimitive(property);
      },
      JSXAttribute(node) {
        const name = node.name.name;
        if (delayProps.has(name))
          context.report({ node, messageId: "delayProp", data: { name } });
        if (!node.value) return;
        if (name === "open")
          some(node.value, (child) => {
            if (child.type === "Identifier") openStates.add(variableOf(child));
            return false;
          });
        if (
          hoverEvent.test(name) ||
          (/^on[A-Z]/.test(name) && insideTrigger(node))
        )
          handlers.push(node.value);
      },
      JSXSpreadAttribute(node) {
        reportDelayObject(node.argument);
      },
      Property(node) {
        if (
          node.parent.type === "ObjectExpression" &&
          hoverEvent.test(keyName(node.key))
        )
          handlers.push(node.value);
      },
      ConditionalExpression(node) {
        if (
          typeof node.consequent.value !== "number" ||
          typeof node.alternate.value !== "number" ||
          !testsMac(node.test)
        )
          return;
        for (let parent = node.parent; parent; parent = parent.parent) {
          const name = keyName(parent.id ?? parent.key);
          if (name === undefined) continue;
          if (/hover|delay/i.test(name))
            context.report({ node, messageId: "platformDelay" });
          return;
        }
      },
      "Program:exit"() {
        const reported = new Set();
        for (const handler of handlers)
          reaches(handler, (node) => {
            if (!reported.has(node) && delaysOpening(node)) {
              reported.add(node);
              context.report({ node, messageId: "hoverTimer" });
            }
            return false;
          });
      },
    };
  },
};
