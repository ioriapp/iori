import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { ESLint } from "eslint";
import { ruleTester } from "./rule-tester.mjs";
import elements from "../rules/no-raw-ui-elements.mjs";
import palette from "../rules/no-raw-palette-color.mjs";

const eslint = new ESLint({ cwd: resolve(import.meta.dirname, "../../..") });

async function lintView(jsx) {
  const [result] = await eslint.lintText(
    `import { Button } from "./components/ui/button.tsx";
     import { Badge } from "./components/ui/badge.tsx";
     import { Command } from "./components/ui/command.tsx";
     import { DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader } from "./components/ui/dialog.tsx";
     import { DropdownMenuItem } from "./components/ui/dropdown-menu.tsx";
     import { InputGroupButton } from "./components/ui/input-group.tsx";
     import { ItemButton } from "./components/ui/item-button.tsx";
     import { Kbd } from "./components/ui/kbd.tsx";
     import { PopoverContent } from "./components/ui/popover.tsx";
     import { SelectTrigger } from "./components/ui/select.tsx";
     import { SheetContent, SheetHeader } from "./components/ui/sheet.tsx";
     import { SidebarMenu } from "./components/ui/sidebar.tsx";
     import { Tabs, TabsList } from "./components/ui/tabs.tsx";
     import { ToggleGroupItem } from "./components/ui/toggle-group.tsx";
     import { FieldRow, FlatSettingRow } from "./components/page-layout.tsx";
     import { SimpleFields } from "./teams/agents/CliDefinitionForms.tsx";
     import { workRowMenu } from "./components/NavList.tsx";
     const view = ${jsx};`,
    { filePath: "apps/client/src/ButtonExample.tsx" },
  );
  return result.messages.map(({ ruleId, messageId }) => [ruleId, messageId]);
}

async function assertRestyleError(jsx) {
  const errors = await lintView(jsx);
  assert.deepEqual(
    errors.map(([ruleId]) => ruleId),
    ["shadcn/no-restyle"],
    jsx,
  );
}

test("shared controls and rows reject zero gap across breakpoints", async () => {
  for (const component of [
    "DialogFooter",
    "DialogHeader",
    "DialogDescription",
    "DialogBody",
    "SheetHeader",
    "FieldRow",
    "FlatSettingRow",
    "SimpleFields",
    "Button",
    "ItemButton",
    "Badge",
    "Kbd",
    "ToggleGroupItem",
    "DropdownMenuItem",
    "InputGroupButton",
    "SelectTrigger",
  ]) {
    const prop = component === "SimpleFields" ? "rowClassName" : "className";
    for (const token of ["gap-0", "mobile:gap-0", "sm:gap-0"]) {
      await assertRestyleError(`<${component} ${prop}="${token}" />`);
    }
  }
});

test("containers can join sections and controls can keep a compact gap", async () => {
  assert.deepEqual(
    await lintView(`<>
      <DialogContent className="gap-0" />
      <SheetContent className="gap-0" />
      <PopoverContent className="gap-0" />
      <SidebarMenu className="gap-0" />
      <Command className="gap-0" />
      <Tabs className="gap-0" />
      <TabsList className="mobile:gap-0" />
      <Button className="gap-1" />
      <ItemButton kind="row" className="mobile:gap-0.5" />
    </>`),
    [],
  );
});

test("DialogFooter keeps the standard button gap across breakpoints", async () => {
  await assertRestyleError('<DialogFooter className="sm:gap-1" />');
  assert.deepEqual(
    await lintView(
      '<DialogFooter className="shrink-0 flex-wrap pt-2 short-landscape:flex-row short-landscape:justify-end mobile:[&_button]:text-sm" />',
    ),
    [],
  );
});

test("ItemButton and its direct children cannot draw button frames", async () => {
  for (const jsx of [
    '<ItemButton kind="inline" className="border rounded-md" />',
    '<ItemButton kind="row"><span className="border rounded-md">Board</span></ItemButton>',
    '<ItemButton kind="inline" className={toggleVariants()} />',
    '<ItemButton kind="inline" className={cn(toggleVariants({ size: "xs" }), "gap-1")} />',
  ]) {
    assert.deepEqual(
      await lintView(jsx),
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
      await lintView(`<div className="${token}" />`),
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
      await lintView(jsx),
      [["iori/no-button-restyle", "height"]],
      jsx,
    );
  }
});

test("toggles and framed or small pressed ghost buttons keep the control height", async () => {
  for (const jsx of [
    '<ToggleGroupItem value="recent" className="mobile:min-h-touch" />',
    '<Toggle className="h-10" />',
    '<Button variant="ghost" className="border border-input mobile:min-h-touch" />',
    '<Button variant="ghost" size="icon-xs" aria-pressed={viewed} className="mobile:size-10" />',
  ]) {
    assert.deepEqual(
      await lintView(jsx),
      [["iori/no-button-restyle", "height"]],
      jsx,
    );
  }
});

test("filled ghost buttons keep the control height", async () => {
  const errors = await lintView(
    '<Button variant="ghost" className={cn("mobile:min-h-touch", active ? "bg-sidebar-primary" : "text-muted-foreground")} />',
  );
  // The fill itself is also rejected by shadcn/no-restyle.
  assert.deepEqual(
    errors.filter(([ruleId]) => ruleId === "iori/no-button-restyle"),
    [["iori/no-button-restyle", "height"]],
  );
});

test("standard buttons, hover rows, tab underlines and shared classes remain valid", async () => {
  assert.deepEqual(
    await lintView(`<>
    <Button variant="outline" />
    <Button variant="ghost" className="min-h-10 hover:bg-accent" />
    <ItemButton kind="tab" className="rounded-md border-b-2 hover:bg-accent" />
    <ItemButton kind="row" className="border-t border-b hover:bg-accent" />
    <Button variant="ghost" className={workRowMenu} />
    <Button variant="ghost" className="h-auto min-h-11 w-full justify-start border-transparent hover:bg-accent" />
    <Button variant="ghost" size="icon-xs" aria-pressed={held} className="cursor-grab mobile:size-10" />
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
