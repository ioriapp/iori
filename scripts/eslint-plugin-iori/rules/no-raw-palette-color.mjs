// Check standalone strings too: helpers and lookup tables may live in .ts
// files with no JSX or direct calls to cn().
const palette =
  /(?:^|[\s:!])((?:bg|text|border(?:-[trblxyse])?|divide|outline|ring(?:-offset)?|inset-ring|shadow|inset-shadow|drop-shadow|text-shadow|fill|stroke|accent|caret|decoration|from|via|to|placeholder)-(?:black|white|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|mauve|olive|mist|taupe)-\d+))(?=[!\s/]|$)/g;
export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      palette:
        "{{color}} は固定色です。index.css の用途別の色（bg-primary、text-foreground など）を使ってください。",
    },
  },
  create(context) {
    function check(node, text) {
      if (typeof text !== "string") return;
      for (const [, color] of text.matchAll(palette))
        context.report({ node, messageId: "palette", data: { color } });
    }
    return {
      Literal(node) {
        check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.raw);
      },
    };
  },
};
