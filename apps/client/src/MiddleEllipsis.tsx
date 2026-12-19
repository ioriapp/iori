import { useLayoutEffect, useRef, useState } from "react";

function shorten(text: string, fits: (candidate: string) => boolean) {
  const parts = Array.from(
    new Intl.Segmenter().segment(text),
    (part) => part.segment,
  );
  let low = 0;
  let high = parts.length;
  const candidate = (count: number) =>
    `${parts.slice(0, Math.ceil(count / 2)).join("")}…${count ? parts.slice(-Math.floor(count / 2) || parts.length).join("") : ""}`;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(candidate(mid))) low = mid;
    else high = mid - 1;
  }
  return candidate(low);
}

/** Fit the name to its actual available width, preserving both ends. */
export function MiddleEllipsis({
  text,
  className = "nav-worktree-name",
  twoLines = false,
}: {
  text: string;
  className?: string;
  twoLines?: boolean;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const [fitted, setFitted] = useState(text);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    const context = twoLines
      ? null
      : document.createElement("canvas").getContext("2d");
    const update = () => {
      if (twoLines) {
        // Word boundaries and punctuation affect wrapping. Measure the actual
        // lines in this span, whose contents are managed here in this mode.
        const height = Math.round(
          parseFloat(getComputedStyle(node).lineHeight) * 2,
        );
        const fits = (value: string) => {
          node.textContent = value;
          return (
            node.scrollHeight <= height && node.scrollWidth <= node.clientWidth
          );
        };
        if (!fits(text) && node.clientWidth)
          node.textContent = shorten(text, fits);
        return;
      }
      if (!context) return;
      context.font = getComputedStyle(node).font;
      // A shrink-to-fit label can be a fraction of a pixel wider than clientWidth.
      const width = node.getBoundingClientRect().width;
      if (width <= 0 || context.measureText(text).width <= width + 0.5) {
        setFitted(text);
        return;
      }
      setFitted(
        shorten(text, (value) => context.measureText(value).width <= width),
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    update();
    let active = true;
    void document.fonts.ready.then(() => {
      if (active) update();
    });
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [text, twoLines]);
  return (
    <span
      ref={element}
      className={
        twoLines
          ? `line-clamp-2 text-balance whitespace-normal [overflow-wrap:anywhere] ${className}`
          : className
      }
      aria-label={text}
      title={twoLines ? text : undefined}
      data-iori-full-name={text}
    >
      {twoLines ? null : fitted}
    </span>
  );
}
