import { useLayoutEffect, useRef } from "react";

const segmenter = new Intl.Segmenter();
let context: CanvasRenderingContext2D | null | undefined;

function shorten(text: string, fits: (candidate: string) => boolean) {
  const parts = Array.from(segmenter.segment(text), (part) => part.segment);
  let low = 0;
  let high = Math.max(0, parts.length - 2);
  const candidate = (count: number) => {
    const left = Math.ceil(count / 2);
    const right = parts.length - Math.floor(count / 2);
    let start = parts.slice(0, left).join("");
    let end = parts.slice(right).join("");
    // Drop a single letter cut from a word, but keep whole words like "a".
    if (/[a-z]/iu.test(parts[left])) start = start.replace(/\s[a-z]$/iu, "");
    if (/[a-z]/iu.test(parts[right - 1])) end = end.replace(/^[a-z]\s/iu, "");
    return `${start.trimEnd()}…${end.trimStart()}`;
  };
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
  const measurement = useRef<
    | {
        text: string;
        width: number;
        font: string;
        lineHeight?: string;
      }
    | undefined
  >(undefined);
  useLayoutEffect(() => {
    const node = element.current;
    const label = node?.firstChild as Text | null;
    if (!node || !label) {
      measurement.current = undefined;
      return;
    }
    // React supplies the initial text. Keep that same node through every
    // candidate so ancestor selectors never have to handle a child removal.
    const write = (value: string) => {
      if (label.data !== value) label.data = value;
    };
    let observedWidth: number | undefined;
    const update = () => {
      const style = getComputedStyle(node);
      const font = style.font;
      const lineHeight = twoLines ? style.lineHeight : undefined;
      const rectWidth = twoLines
        ? node.clientWidth
        : node.getBoundingClientRect().width;
      const width = twoLines
        ? rectWidth
        : (observedWidth ??
          (node.offsetWidth > 0 && Math.abs(rectWidth - node.offsetWidth) > 1
            ? node.offsetWidth
            : rectWidth));
      // ResizeObserver also fires on mount and when only the height changes.
      const previous = measurement.current;
      if (
        previous?.text === text &&
        previous.width === width &&
        previous.font === font &&
        previous.lineHeight === lineHeight
      )
        return;
      measurement.current = { text, width, font, lineHeight };
      if (width <= 0) return;
      if (lineHeight !== undefined) {
        // Word boundaries and punctuation affect wrapping. Measure actual lines.
        const height = Math.ceil(parseFloat(lineHeight) * 2) + 1;
        const fits = (value: string) => {
          write(value);
          return node.scrollHeight <= height && node.scrollWidth <= width;
        };
        if (!fits(text)) write(shorten(text, fits));
        return;
      }
      if (context === undefined)
        context = document.createElement("canvas").getContext("2d");
      const canvas = context;
      if (!canvas) return;
      canvas.font = font;
      // A shrink-to-fit label can be a fraction of a pixel wider than clientWidth.
      write(
        canvas.measureText(text).width <= width + 0.5
          ? text
          : shorten(text, (value) => canvas.measureText(value).width <= width),
      );
    };
    // A web font can replace a fallback without changing the CSS font string.
    const fontsLoaded = () => {
      measurement.current = undefined;
      update();
    };
    const observer = new ResizeObserver((entries) => {
      const inlineSize =
        entries?.[0]?.contentBoxSize?.[0]?.inlineSize ??
        entries?.[0]?.contentRect?.width;
      if (typeof inlineSize === "number" && inlineSize > 0)
        observedWidth = inlineSize;
      update();
    });
    observer.observe(node);
    document.fonts.addEventListener("loadingdone", fontsLoaded);
    update();
    return () => {
      document.fonts.removeEventListener("loadingdone", fontsLoaded);
      observer.disconnect();
    };
  }, [text, twoLines, className]);
  return (
    <span
      ref={element}
      className={
        twoLines
          ? `line-clamp-2 whitespace-normal wrap-anywhere ${className}`
          : className
      }
      aria-label={text}
      title={twoLines ? text : undefined}
      data-iori-full-name={text}
    >
      {text}
    </span>
  );
}
