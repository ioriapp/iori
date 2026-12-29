// A spread after the frame can silently replace it. Allow spreads that only
// supply other props, including conditional aria-describedby attributes.
function maySetFrame(expression) {
  if (expression.type === "ConditionalExpression")
    return (
      maySetFrame(expression.consequent) || maySetFrame(expression.alternate)
    );
  if (expression.type === "LogicalExpression" && expression.operator === "&&")
    return maySetFrame(expression.right);
  if (expression.type !== "ObjectExpression") return true;
  return expression.properties.some((property) =>
    property.type === "SpreadElement"
      ? maySetFrame(property.argument)
      : property.computed ||
        (property.key.name ?? property.key.value) === "frame",
  );
}

export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      dynamicFrame:
        "DialogContent の frame は用途ごとに文字列リテラルで固定するか省略してください。",
    },
  },
  create(context) {
    const names = new Set(["DialogContent"]);
    return {
      ImportSpecifier({ imported, local }) {
        if (imported.name === "DialogContent") names.add(local.name);
      },
      JSXOpeningElement({ name, attributes }) {
        if (
          !names.has(
            name.type === "JSXMemberExpression"
              ? name.property.name
              : name.name,
          )
        )
          return;
        for (const attribute of attributes.toReversed()) {
          if (attribute.type === "JSXSpreadAttribute") {
            if (!maySetFrame(attribute.argument)) continue;
          } else {
            if (attribute.name.name !== "frame") continue;
            const value =
              attribute.value?.type === "JSXExpressionContainer"
                ? attribute.value.expression
                : attribute.value;
            if (value?.type === "Literal" && typeof value.value === "string")
              return;
          }
          context.report({ node: attribute, messageId: "dynamicFrame" });
          return;
        }
      },
    };
  },
};
