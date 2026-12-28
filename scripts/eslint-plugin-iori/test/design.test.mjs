import { ruleTester } from "./rule-tester.mjs";
import elements from "../rules/no-raw-ui-elements.mjs";
import palette from "../rules/no-raw-palette-color.mjs";

ruleTester.run("no-raw-ui-elements", elements, {
  valid: [
    {
      filename: "catalog.tsx",
      code: "const example = <NavListItem label={<Button/>}/>;",
    },
    {
      filename: "preview.tsx",
      code: "const fields=<><Select/><Input/><Radio/></>;",
    },
  ],
  invalid: ["button", "select", "input"].map((tag) => ({
    filename: "catalog.tsx",
    code: `const view=<${tag} {...props}/>;`,
    errors: [{ messageId: "raw" }],
  })),
});
ruleTester.run("no-raw-palette-color", palette, {
  valid: [
    'const classes = "bg-primary/90 dark:text-foreground border-status-failed-border";',
    'const name="blue-500.svg"',
  ],
  invalid: [
    {
      code: 'const classes = { active: "hover:bg-blue-500/70 dark:!text-white" }',
      errors: [{ messageId: "palette" }, { messageId: "palette" }],
    },
    {
      filename: "view.tsx",
      code: "const view=<span className={`border-l-red-500 ${selected}`}/>;",
      errors: [{ messageId: "palette" }],
    },
  ],
});
