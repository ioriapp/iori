import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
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
  style: Record<string, unknown> = {
    setProperty(name: string, value: string) {
      this[name] = value;
    },
    removeProperty(name: string) {
      delete this[name];
    },
  };
  listeners = new Map<string, Set<(event: unknown) => void>>();
  id = "";
  type = "text";
  disabled = false;
  tabIndex = 0;
  private _value = "";
  options: TestElement[] = [];
  focusCalls: unknown[] = [];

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

  get firstChild(): TestNode | null {
    return this.childNodes[0] ?? null;
  }

  get children(): TestElement[] {
    return this.childNodes.filter(
      (child): child is TestElement => child instanceof TestElement,
    );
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

  insertAdjacentElement(position: string, element: TestElement): TestElement {
    if (position === "afterbegin") {
      this.insertBefore(element, this.firstChild);
    } else {
      this.appendChild(element);
    }
    return element;
  }

  remove(): void {
    this.parentNode?.removeChild(this);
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

  focus(options?: unknown): void {
    this.focusCalls.push(options);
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

  dispatchEvent(event: { type: string; defaultPrevented?: boolean }): boolean {
    Object.defineProperties(event, {
      target: { value: this, configurable: true },
      currentTarget: { value: this, configurable: true },
    });
    for (const listener of this.listeners.get(event.type) ?? []) {
      listener(event);
    }
    return !event.defaultPrevented;
  }

  querySelectorAll(): TestElement[] {
    return [];
  }

  getBoundingClientRect() {
    return { width: 100, height: 32, top: 0, left: 0, right: 100, bottom: 32 };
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
  cookie: "",
  oninput: null,
  head: null as unknown as TestElement,
  body: null as unknown as TestElement,
  documentElement: null as unknown as TestElement,
  getElementsByTagName(tag: string) {
    return tag.toLowerCase() === "head" ? [testDocument.head] : [];
  },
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
  createTreeWalker(root: TestElement) {
    const elements: TestElement[] = [];
    const visit = (node: TestElement) => {
      for (const child of node.childNodes) {
        if (child instanceof TestElement) {
          elements.push(child);
          visit(child);
        }
      }
    };
    visit(root);
    let index = -1;
    return {
      currentNode: root as TestNode,
      nextNode() {
        index += 1;
        return elements[index] ?? null;
      },
    };
  },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {
    return true;
  },
};
type TestDocument = typeof testDocument;
testDocument.head = new TestElement("head");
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
    innerWidth: 375,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({
      matches: true,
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
  NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 },
  MutationObserver: class {
    observe() {}
    disconnect() {}
  },
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  getComputedStyle: () => ({
    animationName: "none",
    display: "block",
    visibility: "visible",
    pointerEvents: "auto",
  }),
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
    const cleanUrl = url.split("?")[0];
    if (cleanUrl.endsWith(".svg")) {
      return {
        format: "module",
        source: "export default 'data:image/svg+xml,';",
        shortCircuit: true,
      };
    }
    if (cleanUrl.endsWith(".css") || cleanUrl.endsWith(".txt")) {
      return {
        format: "module",
        source: "export default '';",
        shortCircuit: true,
      };
    }
    if (cleanUrl.endsWith(".json")) {
      return {
        format: "module",
        source: `export default ${readFileSync(fileURLToPath(cleanUrl), "utf8")};`,
        shortCircuit: true,
      };
    }
    if (cleanUrl.endsWith(".tsx")) {
      const filePath = fileURLToPath(cleanUrl);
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
const { SidebarProvider, SidebarTrigger } =
  await import("./components/ui/sidebar.tsx");
const { Navigation } = await import("./Navigation.tsx");

test("NavigationはMobileモードでも検索入力欄をTab到達可能かつ自動補完抑止にし、ドロワー開時は検索欄へ自動フォーカスしない", async (t) => {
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
      React.createElement(
        SidebarProvider,
        null,
        React.createElement(SidebarTrigger),
        React.createElement(Navigation, {
          showForgeStatus: false,
          clisRevision: 0,
          childRows: () => ({
            hostKey: "host",
            children: [],
            t: (key: string) => key,
            onOpen: () => {},
            onStop: () => {},
            onBranch: () => {},
            onDrag: () => () => {},
            dragViews: false,
            errors: {},
            branches: {},
          }),
          isChildWorktree: () => false,
          sessionsFor: () => [],
          t: (key: string) => key,
          hosts: [],
          onReorderHosts: () => {},
          onCollapsedChange: () => {},
          loadedHistoryHosts: [],
          onReorderFolders: () => {},
          observedHosts: {},
          homeActive: false,
          onHome: () => {},
          onTeams: () => {},
          connectedHosts: [],
          issueRepositories: {},
          folders: [],
          historyError: {},
          removeError: "",
          dragViews: false,
          onRetryHistory: () => {},
          onDeleteWorktree: () => {},
          onCreate: () => {},
          onOpenIssues: () => {},
          onSelectWorktree: () => {},
          onOpenView: () => {},
          onOpenCi: () => {},
          onDragView: () => () => {},
          attentionCount: 0,
          onAttention: () => {},
          terminalErrors: {},
          onOpenTerminal: () => {},
          onCloseTerminal: () => {},
          onAddFolder: () => {},
          onRemoveFolder: () => {},
          onSettings: () => {},
        }),
      ),
    );
  });
  await setImmediate();

  const trigger = findElement(
    container,
    (el) => el.getAttribute("data-slot") === "sidebar-trigger",
  );
  assert.ok(trigger, "sidebar trigger should be rendered");

  flushSync(() => {
    dispatchDomEvent(trigger, "click");
  });
  await setImmediate();

  const drawer = findElement(
    testDocument.body,
    (el) =>
      el.getAttribute("data-slot") === "sidebar" &&
      el.getAttribute("data-mobile") === "true",
  );
  assert.ok(drawer, "mobile sidebar drawer should open in document.body");

  const searchInput = findElement(
    drawer,
    (el) =>
      el.tagName === "INPUT" && el.getAttribute("aria-label") === "Search",
  );
  assert.ok(searchInput, "search input should be rendered in mobile drawer");
  assert.notEqual(searchInput.getAttribute("tabindex"), "-1");
  assert.equal(searchInput.tabIndex, 0);
  assert.equal(searchInput.getAttribute("autocomplete"), "off");
  assert.equal(searchInput.getAttribute("spellcheck"), "false");
  const activeElement = () => testDocument.activeElement;
  assert.equal(activeElement()?.getAttribute("data-slot"), "sidebar");
  assert.notEqual(activeElement()?.getAttribute("aria-label"), "Search");
});
