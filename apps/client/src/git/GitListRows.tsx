import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { VirtualRows } from "../reading/VirtualRows.tsx";

export type ListScroll = { element: HTMLDivElement; margin: number };

/** On short panes the controls scroll away with the rows. Keep the same
 * controls mounted when the keyboard changes the available height. */
export function useGitListScroll(rowHeight: number) {
  const viewport = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState<ListScroll>();
  useLayoutEffect(() => {
    const element = viewport.current;
    const controls = header.current;
    if (!element || !controls) return;
    let top = element.scrollTop;
    let hidden = false;
    const remember = () => {
      if (element.clientHeight) top = element.scrollTop;
    };
    const measure = () => {
      // SplitPane hides the list while the user reads a diff or a commit.
      if (!element.clientHeight) {
        hidden = true;
        return;
      }
      if (hidden) {
        element.scrollTop = top;
        hidden = false;
      }
      const margin = controls.offsetHeight;
      const short =
        element.clientHeight < 500 || element.clientHeight < margin + rowHeight;
      setScroll((previous) =>
        !short
          ? undefined
          : previous?.margin === margin
            ? previous
            : { element, margin },
      );
    };
    measure();
    element.addEventListener("scroll", remember);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(controls);
    return () => {
      element.removeEventListener("scroll", remember);
      observer.disconnect();
    };
  }, [rowHeight]);
  return { viewport, header, scroll };
}

type RowProps = Pick<
  ComponentProps<typeof VirtualRows>,
  | "count"
  | "rowHeight"
  | "rowKey"
  | "renderRow"
  | "onRange"
  | "label"
  | "dataId"
>;

export function GitListRows({
  scroll,
  ...props
}: RowProps & { scroll?: ListScroll }) {
  return scroll ? (
    <ScrollingRows {...props} scroll={scroll} />
  ) : (
    <VirtualRows
      {...props}
      className="py-0.5 [&_.reading-virtual-row]:w-full"
    />
  );
}

/** Share the outer viewport without rendering the whole repository. */
function ScrollingRows({
  scroll,
  count,
  rowHeight,
  rowKey,
  renderRow,
  onRange,
  label,
}: RowProps & { scroll: ListScroll }) {
  const rows = useVirtualizer({
    count,
    getScrollElement: () => scroll.element,
    scrollMargin: scroll.margin,
    getItemKey: rowKey,
    estimateSize: () => rowHeight,
  });
  useLayoutEffect(() => rows.measure(), [rows, rowHeight]);
  const items = rows.getVirtualItems();
  const first = items[0]?.index;
  const last = items.at(-1)?.index;
  useEffect(() => {
    if (first !== undefined && last !== undefined) onRange?.(first, last);
  }, [first, last, onRange]);
  return (
    <div
      className="reading-virtual relative shrink-0"
      style={{ height: rows.getTotalSize() }}
      data-iori-row-count={count}
      aria-label={label}
    >
      {items.map((item) => (
        <div
          key={item.key}
          className="reading-virtual-row absolute left-0 w-full"
          data-index={item.index}
          style={{ top: item.start - scroll.margin, height: item.size }}
        >
          {renderRow(item.index)}
        </div>
      ))}
    </div>
  );
}
