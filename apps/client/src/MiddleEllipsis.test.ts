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
