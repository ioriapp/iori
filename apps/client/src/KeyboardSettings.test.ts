import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const srcRoot = path.dirname(fileURLToPath(import.meta.url));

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
  disabled = false;
  tabIndex = 0;
  private _value = "";
  options: TestElement[] = [];
  scrollCalls: unknown[] = [];

  get value(): string {
    return this._value;
  }

  set value(next: string) {
    this._value = next;
  }

  get autocomplete(): string {
    return this.attributes.get("autocomplete") ?? "";
  }

  set autocomplete(next: string) {
    this.attributes.set("autocomplete", next);
  }

  constructor(tagName = "fragment") {
    this.tagName = tagName.toUpperCase();
    this.nodeName = this.tagName;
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

  scrollIntoView(options?: unknown): void {
    this.scrollCalls.push(options);
  }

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

function findElement(
  root: TestElement,
  predicate: (el: TestElement) => boolean,
): TestElement | undefined {
  if (predicate(root)) return root;
  for (const child of root.childNodes) {
    if (child instanceof TestElement) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
  }
  return undefined;
}

function dispatchDomEvent(target: TestElement, type: string): void {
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
    if (url.endsWith(".tsx")) {
      const filePath = fileURLToPath(url);
      const source = readFileSync(filePath, "utf8");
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
const { KeyboardSettings } = await import("./KeyboardSettings.tsx");
const { getDefaultTerminalAccessoryLayout } =
  await import("./terminal/terminal-accessory-layout.ts");

test("KeyboardSettingsのキーを追加ジャンプボタンで有効な追加フォーム入力欄へフォーカス移動し自動補完を抑止する", (t) => {
  const container = new TestElement("div");
  testDocument.body.appendChild(container);
  testDocument.activeElement = null;
  const root = createRoot(container as unknown as HTMLElement);
  t.after(() => {
    flushSync(() => root.unmount());
    testDocument.body.removeChild(container);
  });

  flushSync(() => {
    root.render(
      React.createElement(KeyboardSettings, {
        t: (key: string) => key,
        layout: getDefaultTerminalAccessoryLayout(),
        onChange: () => {},
      }),
    );
  });

  const jumpButton = findElement(
    container,
    (el) => el.getAttribute("data-iori-action") === "keyboard-jump-add-key",
  );
  assert.ok(jumpButton, "keyboard-jump-add-key button should be rendered");

  const keyInput = findElement(
    container,
    (el) => el.id === "keyboard-key-value",
  );
  const textInput = findElement(
    container,
    (el) => el.id === "keyboard-key-text",
  );
  assert.ok(keyInput);
  assert.ok(textInput);
  assert.equal(keyInput.getAttribute("autocomplete"), "off");
  assert.equal(textInput.getAttribute("autocomplete"), "off");

  const activeId = () => testDocument.activeElement?.id;

  dispatchDomEvent(jumpButton, "click");
  assert.equal(activeId(), "keyboard-key-value");
  assert.deepEqual(keyInput.scrollCalls, [
    { behavior: "smooth", block: "center" },
  ]);

  keyInput.disabled = true;
  dispatchDomEvent(jumpButton, "click");
  assert.equal(activeId(), "keyboard-key-text");
  assert.deepEqual(textInput.scrollCalls, [
    { behavior: "smooth", block: "center" },
  ]);
});

test("キーボード設定で操作をキーの後ろへ移動し、非表示にできる", (t) => {
  const container = new TestElement("div");
  testDocument.body.appendChild(container);
  const root = createRoot(container as unknown as HTMLElement);
  t.after(() => {
    flushSync(() => root.unmount());
    testDocument.body.removeChild(container);
  });

  let layout = getDefaultTerminalAccessoryLayout();
  const render = () =>
    flushSync(() => {
      root.render(
        React.createElement(KeyboardSettings, {
          t: (key: string) => key,
          layout,
          onChange: (next) => {
            layout = next;
          },
        }),
      );
    });
  render();
  const click = (label: string) => {
    const button = findElement(
      container,
      (el) => el.getAttribute("aria-label") === label,
    );
    assert.ok(button, label);
    flushSync(() => dispatchDomEvent(button, "click"));
    render();
  };
  assert.equal(
    findElement(
      container,
      (el) => el.getAttribute("aria-label") === "Show button names",
    )?.getAttribute("aria-checked"),
    "false",
  );
  click("Image Move down");
  assert.ok(
    layout.orderedIds.indexOf("action:image") >
      layout.orderedIds.indexOf("escape"),
  );
  click("Show “Image”");
  assert.ok(!layout.visibleIds.includes("action:image"));
  assert.ok(layout.visibleIds.includes("escape"));
});
