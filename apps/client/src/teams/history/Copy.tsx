import { useEffect, useState } from "react";
import { Check, CircleAlert, Copy as CopyIcon } from "lucide-react";
import { Button } from "../../components/ui/button.tsx";
import { useUiTranslation } from "../../components/use-ui-translation.ts";
import { native } from "../../native.ts";

export function Copy({
  text,
  label,
  variant = "ghost",
  disabled,
}: {
  text: string | (() => string | Promise<string>);
  label: string;
  variant?: "outline" | "ghost";
  disabled?: boolean;
}) {
  const t = useUiTranslation();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<"Copied" | "Could not copy.">();
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(undefined), 1800);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  async function copy() {
    setFeedback(undefined);
    setPending(true);
    try {
      const value = typeof text === "string" ? text : text();
      if (
        value instanceof Promise &&
        native.isWebRuntime &&
        typeof ClipboardItem !== "undefined" &&
        navigator.clipboard?.write
      ) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": value.then(
              (result) => new Blob([result], { type: "text/plain" }),
            ),
          }),
        ]);
      } else
        await native.clipboardWrite(
          typeof value === "string" ? value : await value,
        );
      setFeedback("Copied");
    } catch {
      setFeedback("Could not copy.");
    } finally {
      setPending(false);
    }
  }
  return (
    <Button
      variant={variant}
      size="xs"
      pending={pending}
      disabled={disabled}
      onClick={() => void copy()}
    >
      {feedback === "Copied" ? (
        <Check />
      ) : feedback ? (
        <CircleAlert />
      ) : (
        <CopyIcon />
      )}
      <span
        className="grid [&>span]:col-start-1 [&>span]:row-start-1"
        aria-live="polite"
      >
        <span className={feedback ? "invisible" : undefined}>{label}</span>
        <span className={feedback ? undefined : "invisible"}>
          {t(feedback ?? "Copied")}
        </span>
      </span>
    </Button>
  );
}
