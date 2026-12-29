import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { ESLint } from "eslint";
import { violations } from "../../check-css-has.mjs";

const eslint = new ESLint({ cwd: resolve(import.meta.dirname, "../../..") });

async function errors(code, file = "App.tsx") {
  const [result] = await eslint.lintText(code, {
    filePath: "apps/client/src/" + file,
  });
  return result.messages.filter(({ ruleId }) => ruleId === "iori/no-broad-has");
}

test("広い祖先や新しいコンテナが子孫の状態を監視する CSS を拒否する", () => {
  for (const selector of [
    "body:has(.open)",
    "html:HAS(.open)",
    ":root:has(.open)",
    "#root:has(~ .overlay, .open)",
    "[data-iori-root]:has(> .open)",
    ".workspace-foo:has(.tab)",
    ".new-container:is(:has(.row))",
    'main { &:has([title=";"]) {} }',
    "@variant has-checked",
    "body:/**/has(\n .row)",
    "body:\\68 as(.row)",
    '@source inline("has-[.row]:flex")',
    "@custom-variant active (&:has(.active))",
    ".shell { @apply group-has-[.open]:flex; }",
  ]) {
    assert.deepEqual(
      violations("apps/client/src/index.css", `\n${selector} {}`),
      [2],
      selector,
    );
  }
});

test("CSS のコメント、通常の属性、単一タブとルートの兄弟だけを見る指定を維持する", () => {
  assert.deepEqual(
    violations(
      "apps/client/src/dock.css",
      `
    /* body:has(.open) */
    .code::before { content: "body:has(.open)"; }
    html[data-iori-window-chrome] .workspace-main {}
    .iori-dock .dv-tab:has(.dock-empty-tab) {}
  `,
    ),
    [],
  );
  assert.deepEqual(
    violations(
      "apps/client/src/index.css",
      `
    #root:has(
      ~ [data-slot="dialog-overlay"],
      ~ [data-slot="sheet-overlay"],
      ~ [data-slot="alert-dialog-overlay"]
    ) .window-drag-strip {}
  `,
    ),
    [],
  );
});

test("Tailwind の複合指定、任意のセレクター、ヘルパーや定数経由でも拒否する", async () => {
  for (const code of [
    '<main className="has-[.row]:flex" />',
    '<div className={cn(open && "md:group-has-[.open]/page:hidden")} />',
    'const classes = "peer-not-has-[[data-active]]/body:grid"',
    'const classes = "has-disabled:opacity-50"',
    'const classes = "not-has-data-[slot=icon]:grid"',
    "const classes = `flex ${other} [&:has(.row)]:grid`",
    'const classes = "[body:has(.active)_&]:hidden"',
    'const classes = "has-[>p]:flex"',
  ])
    assert.equal((await errors(code)).length, 1, code);
  assert.equal(
    (await errors('const c = "group-has-[.x]:grid"', "helpers.ts")).length,
    1,
  );
});

test("許可した部品でも別の指定を重ねたり広い領域に転用したりできない", async () => {
  const icon = "has-data-[icon=inline-end]";
  const button = "components/ui/button.tsx";
  assert.deepEqual(
    await errors(`const buttonVariants = "${icon}:pr-2"`, button),
    [],
  );
  assert.deepEqual(
    await errors(
      'const inputGroupAddonVariants = "has-[>button]:ml-1"',
      "components/ui/input-group.tsx",
    ),
    [],
  );
  assert.deepEqual(
    await errors('const c = "has-window-chrome in-[.has-window-chrome]:pt-2"'),
    [],
  );
  assert.equal(
    (
      await errors(
        `function Page(){return <main className="${icon}:pr-2" />}`,
        button,
      )
    ).length,
    1,
  );
  assert.equal(
    (await errors(`const buttonVariants = "${icon}:pr-2"`)).length,
    1,
  );
  assert.equal(
    (
      await errors(
        `const buttonVariants = "${icon}:group-has-[.open]:pr-2"`,
        button,
      )
    ).length,
    1,
  );
});
