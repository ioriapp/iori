import { useCallback, useLayoutEffect, useRef } from "react";
import "./virtual-tree-motion.css";

type Matches = (row: HTMLElement) => boolean;

function visibleChildren(view: HTMLElement, matches: Matches) {
  const bounds = view.getBoundingClientRect();
  const result = [];
  for (const row of view.querySelectorAll<HTMLElement>(
    ".reading-virtual-row",
  )) {
    const content = row.firstElementChild;
    if (!(content instanceof HTMLElement) || !matches(content)) continue;
    const { top, bottom, height } = row.getBoundingClientRect();
    if (bottom > bounds.top && top < bounds.bottom && height)
      result.push({ content, top: top - bounds.top, height });
  }
  return result;
}

// Only copy visible row contents, never a measured wrapper, a React listener
// or an identifier that a command could mistake for a live item.
function snapshot(view: HTMLElement, matches: Matches) {
  const layer = document.createElement("div");
  layer.className = "virtual-tree-exit";
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");
  for (const { content, top, height } of visibleChildren(view, matches)) {
    const frame = document.createElement("div");
    frame.style.top = top + "px";
    frame.style.height = height + "px";
    const copy = content.cloneNode(true) as HTMLElement;
    for (const element of [copy, ...copy.querySelectorAll("*")]) {
      for (const name of element.getAttributeNames()) {
        if (
          name === "id" ||
          name === "role" ||
          name === "data-path" ||
          name === "data-area" ||
          name.startsWith("aria-") ||
          name.startsWith("data-iori-") ||
          name.startsWith("on")
        )
          element.removeAttribute(name);
      }
    }
    frame.append(copy);
    layer.append(frame);
  }
  return layer;
}

/** Start only from a user toggle. The virtualizer commits its final geometry
 * immediately. A folder may still need its first page before we can enter. */
export function useVirtualTreeMotion(
  viewport: () => HTMLElement | null | undefined,
  enabled: boolean,
) {
  const pending = useRef<(() => void) | undefined>(undefined);
  const cleanup = useRef<(() => void) | undefined>(undefined);
  const cancel = useCallback(() => {
    pending.current = undefined;
    cleanup.current?.();
    cleanup.current = undefined;
  }, []);
  useLayoutEffect(() => cancel, [enabled, cancel]);
  useLayoutEffect(() => pending.current?.());

  function start(
    prepare: (view: HTMLElement) => () => HTMLElement[] | HTMLElement,
    ready?: () => boolean,
  ) {
    cancel();
    const view = viewport();
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    if (!enabled || !view?.clientHeight || reduce.matches) return;
    const top = view.scrollTop;
    const commit = prepare(view);
    let layer: HTMLElement | undefined;
    let entered: HTMLElement[] = [];
    const events = new AbortController();
    const options = { signal: events.signal, capture: true, passive: true };
    for (const type of ["pointerdown", "keydown", "wheel", "resize"])
      window.addEventListener(type, cancel, options);
    view.addEventListener("scroll", cancel, options);
    reduce.addEventListener("change", cancel, options);
    let timer: number | undefined;
    cleanup.current = () => {
      events.abort();
      window.clearTimeout(timer);
      layer?.remove();
      for (const node of entered) node.classList.remove("virtual-tree-enter");
    };
    pending.current = () => {
      if (viewport() !== view || !view.clientHeight || view.scrollTop !== top)
        return cancel();
      if (ready && !ready()) return;
      pending.current = undefined;
      const result = commit();
      if (result instanceof HTMLElement) {
        layer = result;
        if (!layer.childElementCount) return cancel();
        // Attach only after the new scroll extent has been applied. The layer
        // cannot hold the viewport at a scroll offset the list no longer has.
        layer.style.top = top + "px";
        view.append(layer);
      } else {
        entered = result;
        if (!entered.length) return cancel();
        for (const node of entered) node.classList.add("virtual-tree-enter");
      }
      timer = window.setTimeout(cancel, 150);
    };
  }

  function toggle(opening: boolean, matches: Matches, ready?: () => boolean) {
    start(
      (view) => {
        if (opening)
          return () =>
            visibleChildren(view, matches).map((item) => item.content);
        const layer = snapshot(view, matches);
        return () => layer;
      },
      opening ? ready : undefined,
    );
  }

  // Variable-height diffs must keep the sticky header, scroll correction and
  // measurements intact. Fade only bodies revealed by the user's action.
  function reveal(selector: string) {
    start((view) => {
      const visible = () => {
        const bounds = view.getBoundingClientRect();
        return [...view.querySelectorAll<HTMLElement>(selector)].filter(
          (node) => {
            const { top, bottom } = node.getBoundingClientRect();
            return top < bounds.bottom && bottom > bounds.top;
          },
        );
      };
      const before = new Set(visible());
      return () => visible().filter((node) => !before.has(node));
    });
  }
  return { toggle, reveal, cancel };
}
