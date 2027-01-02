import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  flushSync,
  testRoot,
  TestElement,
  TestText,
  testDocument,
} from "./navigation-test-support.ts";
const { MiddleEllipsis } = await import("./MiddleEllipsis.tsx");

const style = { font: "14px sans-serif", lineHeight: "16.1px" };
let resize: () => void;
const fonts = Object.assign(new EventTarget(), {
  ready: Promise.resolve(),
  status: "loaded",
});
Object.assign(testDocument, { fonts });
Object.assign(globalThis, {
  getComputedStyle: () => style,
  ResizeObserver: class {
    constructor(update: () => void) {
      resize = update;
    }
    observe() {}
    disconnect() {}
  },
});

test("2行省略では文字ノードを保持し、同じ寸法の通知で再計測しない", async (t) => {
  const { root, container } = testRoot(t);
  const text = "進捗を共有する作業👩‍💻";
  let reads = 0;
  let width = 40;
  Object.defineProperties(TestElement.prototype, {
    clientWidth: { get: () => width },
    scrollWidth: { get: () => width },
    scrollHeight: {
      get(this: TestElement) {
        reads++;
        const value = (this.firstChild as TestText).data;
        return Math.ceil(
          Math.ceil(
            (Array.from(new Intl.Segmenter().segment(value)).length * 10) /
              width,
          ) * parseFloat(style.lineHeight),
        );
      },
    },
  });
  flushSync(() =>
    root.render(React.createElement(MiddleEllipsis, { text, twoLines: true })),
  );
  const span = container.children[0];
  const original = span.firstChild as TestText;
  assert.equal(original.data, "進捗を共…作業👩‍💻");
  const measured = reads;
  resize();
  await fonts.ready;
  assert.equal(reads, measured);
  width = 30;
  resize();
  assert.equal(span.firstChild, original);
  assert.equal(original.data, "進捗を…業👩‍💻");
  width = 100;
  resize();
  assert.equal(original.data, text);

  // scrollHeight is integral even when two line boxes end between pixels.
  const english = "Check the workspace";
  flushSync(() =>
    root.render(
      React.createElement(MiddleEllipsis, { text: english, twoLines: true }),
    ),
  );
  assert.equal((span.firstChild as TestText).data, english);
});

test("1行省略ではcanvasを共有し、同じ幅での通知を省き、フォント読み込み後に再計測する", async (t) => {
  const { root, container } = testRoot(t);
  let canvases = 0;
  let reads = 0;
  let unit = 20;
  const create = testDocument.createElement;
  t.mock.method(testDocument, "createElement", (tag: string) => {
    const el = create(tag);
    if (tag === "canvas") {
      canvases++;
      Object.assign(el, {
        getContext: () => ({
          measureText(value: string) {
            reads++;
            return {
              width:
                Array.from(new Intl.Segmenter().segment(value)).length * unit,
            };
          },
        }),
      });
    }
    return el;
  });
  const text = "Hello world";
  flushSync(() =>
    root.render(
      ["a", "b"].map((key) =>
        React.createElement(MiddleEllipsis, { key, text }),
      ),
    ),
  );
  const first = () => (container.children[0].firstChild as TestText).data;
  assert.equal(first(), "He…ld");
  assert.equal(canvases, 1);
  const measured = reads;
  resize();
  await fonts.ready;
  assert.equal(reads, measured);
  unit = 8;
  flushSync(() => {
    fonts.dispatchEvent(new Event("loadingdone"));
  });
  assert.equal(first(), text);
});

test("classNameとcomputed fontが通常と太字で変わると、同じspanと文字ノードのまま再計測して省略し直す", async (t) => {
  const { root, container } = testRoot(t);
  const text = "Check the workspace name";
  let reads = 0;
  const width = 100;
  const classOf = (node: TestElement) =>
    (node as TestElement & { className?: string }).className ??
    node.getAttribute("class") ??
    "";
  const bold = (node: TestElement) =>
    /(?:^|\s)font-semibold(?:\s|$)/.test(classOf(node));
  const create = testDocument.createElement;
  t.mock.method(testDocument, "createElement", (tag: string) => {
    const el = create(tag) as TestElement;
    if (tag === "span") {
      Object.defineProperties(el, {
        clientWidth: { get: () => width },
        scrollWidth: { get: () => width },
        scrollHeight: {
          get(this: TestElement) {
            reads++;
            const value = (this.firstChild as TestText).data;
            const segments = Array.from(
              new Intl.Segmenter().segment(value),
            ).length;
            const unit = bold(this) ? 15 : 10;
            return Math.ceil(
              Math.ceil((segments * unit) / width) *
                parseFloat(style.lineHeight),
            );
          },
        },
      });
    }
    return el;
  });
  const originalComputed = globalThis.getComputedStyle;
  Object.assign(globalThis, {
    getComputedStyle: (node: TestElement) => ({
      ...style,
      font: bold(node) ? "bold 14px sans-serif" : "14px sans-serif",
    }),
  });
  t.after(() => {
    Object.assign(globalThis, { getComputedStyle: originalComputed });
  });
  const render = (selected: boolean) =>
    flushSync(() =>
      root.render(
        React.createElement(MiddleEllipsis, {
          text,
          twoLines: true,
          className: `nav-worktree-name min-w-0 flex-1 overflow-hidden whitespace-nowrap ${
            selected ? "font-semibold" : "font-normal"
          }`,
        }),
      ),
    );
  render(false);
  const span = container.children[0];
  const label = span.firstChild as TestText;
  const normal = label.data;
  assert.notEqual(normal, text);
  const normalReads = reads;

  render(true);
  assert.equal(container.children[0], span);
  assert.equal(span.firstChild, label);
  assert.ok(reads > normalReads);
  assert.notEqual(label.data, normal);
  assert.ok(label.data.length < normal.length);
  const boldText = label.data;

  render(false);
  assert.equal(span.firstChild, label);
  assert.equal(label.data, normal);
  assert.notEqual(boldText, normal);
});
