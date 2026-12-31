import { cn } from "cn";
import { Check, Copy } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { native } from "../native.ts";
import { Button } from "./ui/button.tsx";

export function CopyBlock({
  value,
  label,
  valueLabel,
  disabled,
  alignEnd,
  t,
  children,
}: {
  value: string;
  label: string;
  valueLabel?: string;
  disabled?: boolean;
  alignEnd?: boolean;
  t: (key: string) => string;
  children?: ReactNode;
}) {
  const [result, setResult] = useState<{ value: string; ok: boolean }>();
  const current = result?.value === value ? result : undefined;
  const action = t(current?.ok ? "Copied" : label);
  const multiline = value.includes("\n");
  const text = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    const element = text.current;
    if (!element) return;
    const updateEdges = () => {
      element.dataset.left = String(element.scrollLeft > 1);
      element.dataset.right = String(
        element.scrollLeft + element.clientWidth < element.scrollWidth - 1,
      );
    };
    const measure = () => {
      if (alignEnd) element.scrollLeft = element.scrollWidth;
      updateEdges();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener("scroll", updateEdges);
    let active = true;
    void document.fonts.ready.then(() => {
      if (active) measure();
    });
    return () => {
      active = false;
      observer.disconnect();
      element.removeEventListener("scroll", updateEdges);
    };
  }, [alignEnd, value]);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <div
        className={cn(
          "relative min-w-0 flex-1 rounded-md border border-border-subtle bg-muted/60 dark:bg-muted/40",
          multiline ? "pr-11" : "flex items-center pr-10",
        )}
      >
        <pre
          ref={text}
          className={cn(
            "m-0 min-w-0 overflow-x-auto font-mono text-xs leading-relaxed whitespace-pre select-text [font-variant-ligatures:none]",
            "data-[right=true]:[mask-image:linear-gradient(to_right,var(--foreground)_calc(100%-1.75rem),transparent)]",
            "data-[left=true]:[mask-image:linear-gradient(to_right,transparent,var(--foreground)_1.75rem)]",
            "data-[left=true]:data-[right=true]:[mask-image:linear-gradient(to_right,transparent,var(--foreground)_1.75rem,var(--foreground)_calc(100%-1.75rem),transparent)]",
            multiline
              ? "py-3 pl-3.5"
              : "flex-1 py-2 pl-3 [scrollbar-width:none]",
          )}
        >
          <code aria-label={valueLabel}>{value}</code>
        </pre>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className={cn(
            "absolute text-muted-foreground",
            multiline ? "top-2 right-2" : "right-1.5",
          )}
          disabled={disabled}
          aria-label={action}
          title={action}
          onClick={() => {
            void native.clipboardWrite(value).then(
              () => setResult({ value, ok: true }),
              () => setResult({ value, ok: false }),
            );
          }}
        >
          {current?.ok ? (
            <Check className="size-3.5 text-status-complete" />
          ) : (
            <Copy className="size-3.5" />
          )}
        </Button>
      </div>
      {children}
      {current && !current.ok && (
        <p
          role="alert"
          data-iori-state="error"
          className="m-0 w-full text-xs leading-relaxed text-status-failed-text wrap-anywhere"
        >
          {t("Could not copy. Select the text and copy it.")}
        </p>
      )}
    </div>
  );
}
