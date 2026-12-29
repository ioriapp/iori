import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { ESLint } from "eslint";
import { ruleTester } from "./rule-tester.mjs";
import elements from "../rules/no-raw-ui-elements.mjs";
import palette from "../rules/no-raw-palette-color.mjs";

const eslint = new ESLint({ cwd: resolve(import.meta.dirname, "../../..") });

async function lintButtons(jsx) {
  const [result] = await eslint.lintText(
    `import { Button } from "./components/ui/button.tsx";
     import { ItemButton } from "./components/ui/item-button.tsx";
     import { workRowMenu } from "./components/NavList.tsx";
     const view = ${jsx};`,
    { filePath: "apps/client/src/ButtonExample.tsx" },
  );
  return result.messages.map(({ ruleId, messageId }) => [ruleId, messageId]);
}

test("ItemButton and its direct children cannot draw button frames", async () => {
  for (const jsx of [
    '<ItemButton kind="inline" className="border rounded-md" />',
    '<ItemButton kind="row"><span className="border rounded-md">Board</span></ItemButton>',
    '<ItemButton kind="inline" className={toggleVariants()} />',
    '<ItemButton kind="inline" className={cn(toggleVariants({ size: "xs" }), "gap-1")} />',
  ]) {
    assert.deepEqual(
      await lintButtons(jsx),
      [["iori/no-button-restyle", "frame"]],
      jsx,
    );
  }
});

test("parent selectors cannot enlarge descendant buttons", async () => {
  for (const token of [
    "[&_button]:min-h-11",
    "[&>button]:min-h-11",
    "[&_button]:size-touch-lg",
    "[@media(pointer:coarse)]:[&_[data-slot=button]]:size-touch",
  ]) {
    assert.deepEqual(
      await lintButtons(`<div className="${token}" />`),
      [["iori/no-button-restyle", "descendant"]],
      token,
    );
  }
});

test("visible Button variants keep the standard control height", async () => {
  for (const jsx of [
    '<Button variant="outline" className="mobile:min-h-touch" />',
    '<Button variant="outline" className="pointer-coarse:min-h-11" />',
    '<Button variant="outline" className="@max-md/automation:size-11" />',
    '<Button className={cn("gap-1", active && "h-10")} />',
    '<Button variant="default" className="h-11" />',
    '<Button variant="secondary" className="max-md:size-10" />',
    '<Button variant="destructive" className="h-touch" />',
  ]) {
    assert.deepEqual(
      await lintButtons(jsx),
      [["iori/no-button-restyle", "height"]],
      jsx,
    );
  }
});

test("standard buttons, hover rows, tab underlines and shared classes remain valid", async () => {
  assert.deepEqual(
    await lintButtons(`<>
    <Button variant="outline" />
    <Button variant="ghost" className="min-h-10 hover:bg-accent" />
    <ItemButton kind="tab" className="rounded-md border-b-2 hover:bg-accent" />
    <ItemButton kind="row" className="border-t border-b hover:bg-accent" />
    <Button variant="ghost" className={workRowMenu} />
    <div className="[&_button]:h-auto [&_[data-slot=button]]:h-4.5" />
  </>`),
    [],
  );
});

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
