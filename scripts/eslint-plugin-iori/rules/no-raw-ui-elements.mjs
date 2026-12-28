const alternatives = new Map([
  ["button", "<Button> または <NavListItem>"],
  ["input", "<Input>、<Checkbox>、<Radio> または <Switch>"],
  ["select", "<Select> または OS 標準の選択操作が必要なら <NativeSelect>"],
]);

export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      raw: "生の <{{tag}}> は禁止です。{{replacement}} を使ってください。",
    },
  },
  create(context) {
    return {
      JSXOpeningElement({ name }) {
        if (name.type !== "JSXIdentifier") return;
        const replacement = alternatives.get(name.name);
        if (replacement)
          context.report({
            node: name,
            messageId: "raw",
            data: { tag: name.name, replacement },
          });
      },
    };
  },
};
