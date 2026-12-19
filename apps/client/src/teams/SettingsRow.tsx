import { useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "cn";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { useI18n } from "./context.tsx";

export function SettingsRow({
  label,
  hint,
  children,
  className = "",
  error,
  note,
  detail,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
  error?: string;
  note?: string;
  detail?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        "team-setting-row flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2 py-3 max-md:gap-x-4",
        className,
      )}
    >
      <div className="team-setting-copy min-w-0 flex-1 basis-32">
        <span className="team-setting-label block text-sm font-medium text-foreground">
          {t(label)}
        </span>
        {hint && (
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
            {t(hint)}
          </p>
        )}
      </div>
      <div className="team-setting-control ml-auto flex min-w-0 max-w-full items-center justify-end gap-2">
        {children}
      </div>
      {detail && (
        <div className="flex min-w-0 basis-full items-center justify-end gap-2">
          {detail}
        </div>
      )}
      {note && (
        <p
          className="m-0 basis-full text-2xs text-muted-foreground [overflow-wrap:anywhere]"
          role="status"
        >
          {t(note)}
        </p>
      )}
      {error && (
        <p
          className="m-0 basis-full text-xs text-status-failed-text [overflow-wrap:anywhere]"
          role="alert"
        >
          {t(error)}
        </p>
      )}
    </div>
  );
}

export function LimitInput({
  value,
  onChange,
  label,
  id,
  onBlur,
  interval,
  min = 0,
  max,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  id?: string;
  onBlur?: () => void;
  interval?: boolean;
  min?: number;
  max?: number;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string>();
  const displayed = draft ?? value;

  const change = (raw: string) => {
    if (
      max !== undefined &&
      (!/^[0-9]+$/.test(raw) || Number(raw) < min || Number(raw) > max)
    ) {
      setDraft(raw);
      return;
    }
    setDraft(undefined);
    onChange(raw);
  };

  const step = (direction: 1 | -1) => {
    if (max !== undefined) {
      change(
        String(
          Math.max(min, Math.min(max, Number(displayed || min) + direction)),
        ),
      );
      return;
    }
    if (direction === -1 && BigInt(value || "0") === 0n) return;
    const next = BigInt(value || "0") + BigInt(direction);
    onChange(next > 0n ? next.toString() : "");
  };

  return (
    <div className="relative inline-flex min-w-0 items-center">
      <Input
        ref={input}
        id={id}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        role="spinbutton"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value || 0)}
        aria-valuetext={displayed || (max === undefined ? t("Unlimited") : "")}
        value={displayed}
        placeholder={max === undefined ? t("Unlimited") : String(min)}
        className="h-8 w-24 pr-6 text-right font-mono text-xs tabular-nums pointer-coarse:min-h-[40px] pointer-coarse:pr-2"
        onChange={(event) =>
          change(
            max === undefined
              ? event.target.value.replace(/[^0-9]/g, "").replace(/^0+/u, "")
              : event.target.value,
          )
        }
        onBlur={() => {
          setDraft(undefined);
          onBlur?.();
        }}
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            !["ArrowUp", "ArrowDown"].includes(event.key)
          )
            return;
          event.preventDefault();
          step(event.key === "ArrowUp" ? 1 : -1);
        }}
      />
      <div className="absolute inset-y-0.5 right-0.5 flex shrink-0 flex-col justify-center pointer-coarse:static pointer-coarse:ml-1 pointer-coarse:flex-row pointer-coarse:gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          tabIndex={-1}
          data-iori-action="limit-increase"
          aria-label={`${label}: ${t(interval ? "Increase interval" : "Increase limit")}`}
          className="h-3.5 w-5 rounded-xs p-0 text-muted-foreground hover:text-foreground pointer-coarse:border-input"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            input.current?.focus();
            step(1);
          }}
        >
          <ChevronUp className="size-3" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          tabIndex={-1}
          data-iori-action="limit-decrease"
          aria-label={`${label}: ${t(interval ? "Decrease interval" : "Decrease limit")}`}
          disabled={Number(displayed || 0) <= min}
          className="h-3.5 w-5 rounded-xs p-0 text-muted-foreground hover:text-foreground pointer-coarse:border-input"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            input.current?.focus();
            step(-1);
          }}
        >
          <ChevronDown className="size-3" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
