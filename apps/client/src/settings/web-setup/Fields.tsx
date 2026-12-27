import { useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { native, type WebSetupStatus } from "../../native.ts";
import { ErrorMessage, type Translate } from "../shared.tsx";

export function CopyValue({
  value,
  label,
  t,
  children,
}: {
  value: string;
  label: string;
  t: Translate;
  children?: ReactNode;
}) {
  const [result, setResult] = useState<{ value: string; ok: boolean }>();
  const current = result?.value === value ? result : undefined;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <code className="min-w-0 flex-1 basis-52 select-text font-mono text-sm [overflow-wrap:anywhere]">
        {value}
      </code>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          void native.clipboardWrite(value).then(
            () => setResult({ value, ok: true }),
            () => setResult({ value, ok: false }),
          );
        }}
      >
        {t(current?.ok ? "Copied" : label)}
      </Button>
      {children}
      {current && !current.ok && (
        <ErrorMessage
          message={t("Could not copy. Select the text and copy it.")}
        />
      )}
    </div>
  );
}

export function Option({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 text-sm [overflow-wrap:anywhere]">
      <Checkbox
        className="mt-0.5"
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
      />
      {label}
    </label>
  );
}

export function LocalHostAccess({
  host,
  t,
}: {
  host: NonNullable<WebSetupStatus["localHost"]>;
  t: Translate;
}) {
  return (
    <>
      {t("Every browser registered with this WebUI can control this Host.")}
      {host.connectionScope === "loopback" && (
        <span className="block">
          {t(
            "Other devices can control this Host through the WebUI even when only this PC can connect directly.",
          )}
        </span>
      )}
    </>
  );
}

export const funnelWarning =
  "This URL is public on the internet through Funnel. Disable Funnel, then check again.";
