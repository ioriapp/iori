import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ComponentProps } from "react";
import ts from "typescript";
import type { SettingsEditor } from "../settings-save.ts";

const srcRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

class TestElement {
  nodeType = 1;
  tagName: string;
  nodeName: string;
  childNodes: TestNode[] = [];
  parentNode: TestElement | null = null;
  attributes = new Map<string, string>();
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  listeners = new Map<string, Set<(event: unknown) => void>>();
  id = "";
  type = "text";
  disabled = false;
  tabIndex = 0;
  private _value = "";
  options: TestElement[] = [];

  constructor(tagName = "fragment") {
    this.tagName = tagName.toUpperCase();
    this.nodeName = this.tagName;
  }

  get value(): string {
    return this._value;
  }

  set value(next: string) {
    this._value = next;
  }

  get ownerDocument(): TestDocument {
    return testDocument;
  }

  appendChild(child: TestNode): TestNode {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  insertBefore(child: TestNode, before: TestNode | null): TestNode {
    child.parentNode = this;
    const index = before ? this.childNodes.indexOf(before) : -1;
    if (index >= 0) this.childNodes.splice(index, 0, child);
    else this.childNodes.push(child);
    return child;
  }

  removeChild(child: TestNode): TestNode {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) this.childNodes.splice(index, 1);
    child.parentNode = null;
    return child;
  }

  setAttribute(name: string, value: string): void {
    const key = name.toLowerCase();
    this.attributes.set(key, String(value));
    if (key === "id") this.id = String(value);
    if (key === "type") this.type = String(value);
    if (key === "disabled") this.disabled = true;
    if (key === "tabindex") this.tabIndex = Number(value);
  }

  removeAttribute(name: string): void {
    const key = name.toLowerCase();
    this.attributes.delete(key);
    if (key === "id") this.id = "";
    if (key === "disabled") this.disabled = false;
    if (key === "tabindex") this.tabIndex = 0;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name.toLowerCase()) ?? null;
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  focus(): void {
    testDocument.activeElement = this;
  }

  scrollIntoView(): void {}

  contains(node: unknown): boolean {
    if (node === this) return true;
    return this.childNodes.some(
      (child) => child instanceof TestElement && child.contains(node),
    );
  }

  closest(selector: string): TestElement | null {
    const tag = selector.toUpperCase();
    let cursor: TestElement | null = this;
    while (cursor) {
      if (cursor.tagName === tag) return cursor;
      cursor = cursor.parentNode;
    }
    return null;
  }

  dispatchEvent(): boolean {
    return true;
  }

  querySelectorAll(): TestElement[] {
    return [];
  }
}

class TestText {
  nodeType = 3;
  nodeValue: string;
  parentNode: TestElement | null = null;

  constructor(value: string) {
    this.nodeValue = value;
  }
}

type TestNode = TestElement | TestText;

const testDocument = {
  activeElement: null as TestElement | null,
  defaultView: globalThis,
  oninput: null,
  body: null as unknown as TestElement,
  documentElement: null as unknown as TestElement,
  createElement(tag: string) {
    return new TestElement(tag);
  },
  createElementNS(_ns: string, tag: string) {
    return new TestElement(tag);
  },
  createTextNode(text: string) {
    return new TestText(text);
  },
  createComment() {
    return { nodeType: 8, parentNode: null as TestElement | null };
  },
  createDocumentFragment() {
    return new TestElement("fragment");
  },
  addEventListener() {},
  removeEventListener() {},
};
type TestDocument = typeof testDocument;
testDocument.body = new TestElement("body");
testDocument.documentElement = new TestElement("html");

function collectElements(
  root: TestElement,
  predicate: (el: TestElement) => boolean,
): TestElement[] {
  const result: TestElement[] = [];
  if (predicate(root)) result.push(root);
  for (const child of root.childNodes) {
    if (child instanceof TestElement) {
      result.push(...collectElements(child, predicate));
    }
  }
  return result;
}

function dispatchDomEvent(
  target: TestElement,
  type: string,
  extra: Record<string, unknown> = {},
): void {
  const path: TestElement[] = [];
  let cursor: TestElement | null = target;
  while (cursor) {
    path.push(cursor);
    cursor = cursor.parentNode;
  }
  const event = {
    type,
    target,
    currentTarget: target,
    bubbles: true,
    cancelable: true,
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {},
    nativeEvent: {},
    ...extra,
  };
  for (const node of path) {
    event.currentTarget = node;
    for (const listener of node.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

Object.assign(globalThis, {
  window: Object.assign(globalThis, {
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
  }),
  document: testDocument,
  Element: TestElement,
  HTMLElement: TestElement,
  HTMLInputElement: TestElement,
  HTMLButtonElement: TestElement,
  HTMLSelectElement: TestElement,
  HTMLFormElement: class {},
  HTMLIFrameElement: class {},
  DocumentFragment: TestElement,
  Node: TestElement,
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  getComputedStyle: () => ({ animationName: "none" }),
});

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "#native-platform") {
      return next(
        pathToFileURL(path.join(srcRoot, "native-platform-tauri.ts")).href,
        context,
      );
    }
    let base: string | undefined;
    if (specifier.startsWith("@/")) {
      base = path.join(srcRoot, specifier.slice(2));
    } else if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith(pathToFileURL(srcRoot).href) &&
      !path.extname(specifier)
    ) {
      base = path.resolve(
        path.dirname(fileURLToPath(context.parentURL)),
        specifier,
      );
    }
    if (base) {
      for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) {
        if (existsSync(candidate)) {
          return next(pathToFileURL(candidate).href, context);
        }
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith(".css") || url.endsWith(".svg")) {
      return {
        format: "module",
        source: "export default '';",
        shortCircuit: true,
      };
    }
    if (url.endsWith(".tsx")) {
      const filePath = fileURLToPath(url);
      const source = readFileSync(filePath, "utf8").replaceAll(
        "import.meta.glob",
        "(() => ({}))",
      );
      const { outputText } = ts.transpileModule(source, {
        fileName: filePath,
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    }
    return next(url, context);
  },
});

const React = (await import("react")).default;
const { createRoot } = await import("react-dom/client");
const { flushSync } = await import("react-dom");
const { limitKey } = await import("@iori/protocol");
const { AgentSettings } = await import("./AgentSettings.tsx");
const { TeamContext } = await import("./context.tsx");
const { translator } = await import("../i18n.ts");

function collectText(node: TestNode): string {
  if (node instanceof TestText) return node.nodeValue;
  const textContent = (node as { textContent?: unknown }).textContent;
  if (typeof textContent === "string" && node.childNodes.length === 0) {
    return textContent;
  }
  return node.childNodes.map(collectText).join("");
}

function renderSettings(
  t: TestContext,
  options?: Partial<ComponentProps<typeof AgentSettings>>,
  contextOverrides?: Partial<{
    t: (key: string) => string;
    language: string;
    clis: { id: string; name: string; hidden: boolean }[];
    usageSources: {
      cli: string;
      name: string;
      usagePools?: { name: string; modelLabels?: string[] }[];
    }[];
    cliNames: Record<string, string>;
  }>,
) {
  const container = new TestElement("div");
  testDocument.body.appendChild(container);
  const root = createRoot(container as unknown as HTMLElement);
  t.after(() => {
    flushSync(() => root.unmount());
    testDocument.body.removeChild(container);
  });

  flushSync(() => {
    root.render(
      React.createElement(
        TeamContext.Provider,
        {
          value: {
            t: (key: string) => key,
            language: "en",
            clis: [{ id: "claude", name: "Claude", hidden: false }],
            catalogs: {},
            usageSources: [],
            loadingModels: {},
            hostName: "host",
            cliNames: { claude: "Claude" },
            ...contextOverrides,
          },
        },
        React.createElement(AgentSettings, {
          host: "host",
          cli: "claude",
          models: ["claude-sonnet-4"],
          limits: {
            [limitKey("claude", "cli")]: "2",
            [limitKey("claude", "model", "claude-sonnet-4")]: "1",
          },
          onSaved: () => {},
          onChange: async () => true,
          ...options,
        }),
      ),
    );
  });
  return container;
}

test("AgentSettingsは上限削除ボタンをTab移動から外し自動補完を抑止し空欄blurで削除する", (t) => {
  const container = renderSettings(t);
  const spinbuttons = collectElements(
    container,
    (el) => el.tagName === "INPUT" && el.getAttribute("role") === "spinbutton",
  );
  assert.equal(spinbuttons.length, 2);
  for (const input of spinbuttons) {
    assert.equal(input.getAttribute("autocomplete"), "off");
    assert.equal(input.tabIndex, 0);
  }

  const removeButtons = collectElements(
    container,
    (el) =>
      el.tagName === "BUTTON" &&
      (el.getAttribute("aria-label")?.startsWith("Remove limit ") ?? false),
  );
  assert.equal(removeButtons.length, 2);
  for (const button of removeButtons) {
    assert.equal(button.getAttribute("tabindex"), "-1");
  }

  // 空欄にして blur (focusout) するとその上限行が削除される。
  const modelInput = spinbuttons[1];
  const valueSetter = Object.getOwnPropertyDescriptor(
    TestElement.prototype,
    "value",
  )?.set;
  assert.ok(valueSetter);
  flushSync(() => {
    valueSetter.call(modelInput, "");
    dispatchDomEvent(modelInput, "input");
  });
  flushSync(() => {
    dispatchDomEvent(modelInput, "focusout", { relatedTarget: null });
  });

  const remainingInputs = collectElements(
    container,
    (el) => el.tagName === "INPUT" && el.getAttribute("role") === "spinbutton",
  );
  assert.equal(remainingInputs.length, 1);
});

test("離脱時の保存に失敗した上限を再試行し、先に保存した別のCLIの上限も保つ", async (t) => {
  const claude = limitKey("claude", "cli");
  const codex = limitKey("codex", "cli");
  let stored = { [claude]: "2", [codex]: "1" };
  let editor: SettingsEditor | undefined;
  let fail = true;
  const container = renderSettings(t, {
    limits: stored,
    getLimits: () => stored,
    registerEditor: (current) => {
      editor = current;
      return () => {
        editor = undefined;
      };
    },
    onChange: async (next) => {
      if (fail) return false;
      stored = next;
      return true;
    },
  });
  assert.ok(editor);
  assert.equal(editor(), false);
  const [increase] = collectElements(
    container,
    (el) => el.getAttribute("data-iori-action") === "limit-increase",
  );
  flushSync(() => dispatchDomEvent(increase, "click"));
  assert.equal(editor(), true);
  assert.ok(editor.save);
  assert.equal(await editor.save(), false);
  assert.equal(editor(), true);
  stored = { ...stored, [codex]: "4" };
  fail = false;
  assert.equal(await editor.save(), true);
  assert.deepEqual(stored, { [claude]: "3", [codex]: "4" });
  assert.equal(editor(), false);
});

test("AgentSettingsは利用枠の同時実行上限行を表示し、削除で見つからない枠のみ行を消す", (t) => {
  const activePoolKey = limitKey(
    "antigravity",
    "usage",
    "Claude and GPT models",
  );
  const missingPoolKey = limitKey("antigravity", "usage", "Old Pool");
  const modelKey = limitKey("antigravity", "model", "claude-opus");
  const container = renderSettings(
    t,
    {
      cli: "antigravity",
      models: ["claude-opus"],
      limits: {
        [activePoolKey]: "1",
        [missingPoolKey]: "2",
        [modelKey]: "3",
      },
    },
    {
      t: translator("ja"),
      language: "ja",
      clis: [{ id: "antigravity", name: "Antigravity CLI", hidden: false }],
      cliNames: { antigravity: "Antigravity CLI" },
      usageSources: [
        {
          cli: "antigravity",
          name: "Antigravity CLI",
          usagePools: [
            {
              name: "Claude and GPT models",
              modelLabels: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
            },
          ],
        },
      ],
    },
  );
  const poolRows = collectElements(
    container,
    (el) => el.getAttribute("data-iori-usage-limit-pool") !== null,
  );
  assert.deepEqual(
    poolRows.map((el) => el.getAttribute("data-iori-usage-limit-pool")),
    ["Claude and GPT models", "Old Pool"],
  );
  assert.match(
    collectText(poolRows[0]),
    /Claude Opus 5\.5・Claude Sonnet 5\.5/,
  );
  assert.match(
    collectText(poolRows[1]),
    /Old Pool（このHostに見つかりません）/,
  );
  const text = collectText(container);
  assert.match(text, /プロバイダー・モデル/);

  // 常設枠の × を押すと値は消えるが行は残る
  const [activeRemove] = collectElements(
    poolRows[0],
    (el) => el.tagName === "BUTTON" && !el.getAttribute("data-iori-action"),
  );
  flushSync(() => dispatchDomEvent(activeRemove, "click"));
  // 見つからない枠の × を押すと行ごと消える
  const [missingRemove] = collectElements(
    poolRows[1],
    (el) => el.tagName === "BUTTON" && !el.getAttribute("data-iori-action"),
  );
  flushSync(() => dispatchDomEvent(missingRemove, "click"));

  const remainingPoolRows = collectElements(
    container,
    (el) => el.getAttribute("data-iori-usage-limit-pool") !== null,
  );
  assert.deepEqual(
    remainingPoolRows.map((el) =>
      el.getAttribute("data-iori-usage-limit-pool"),
    ),
    ["Claude and GPT models"],
  );
  const [remainingInput] = collectElements(
    remainingPoolRows[0],
    (el) => el.tagName === "INPUT",
  );
  assert.equal(remainingInput.value, "");
});

test("AgentSettingsはusagePools未返却の古いHostで利用枠行とプロバイダー・モデル見出しを出さない", (t) => {
  const container = renderSettings(
    t,
    {
      limits: {
        [limitKey("claude", "cli")]: "2",
        [limitKey("claude", "usage", "Legacy")]: "1",
      },
    },
    {
      t: translator("ja"),
      language: "ja",
      usageSources: [{ cli: "claude", name: "Claude" }],
    },
  );
  assert.equal(
    collectElements(
      container,
      (el) => el.getAttribute("data-iori-usage-limit-pool") !== null,
    ).length,
    0,
  );
  assert.equal(
    collectElements(
      container,
      (el) =>
        el.tagName === "INPUT" && el.getAttribute("role") === "spinbutton",
    ).length,
    1,
  );
  assert.doesNotMatch(
    collectText(container),
    /プロバイダー・モデル(?!を追加|の上限を追加)/,
  );
});
