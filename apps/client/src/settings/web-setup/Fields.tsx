import { useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { Radio } from "../../components/ui/native-fields.tsx";
import { Status, Text, Warning } from "../../components/flow/Notice.tsx";
import {
  native,
  type ListenScope,
  type WebSetupStatus,
  type WebSetupHost,
  type WebSetupTailscaleStatus,
} from "../../native.ts";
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
      <code className="min-w-0 flex-1 basis-52 select-text font-mono text-sm wrap-anywhere mobile:basis-full">
        {value}
      </code>
      <Button
        variant="outline"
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
  ref,
  invalid,
  label,
  checked,
  disabled,
  onChange,
}: {
  ref?: React.Ref<HTMLButtonElement>;
  invalid?: boolean;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 text-sm wrap-anywhere">
      <Checkbox
        ref={ref}
        aria-invalid={invalid}
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange(value === true)}
      />
      {label}
    </label>
  );
}

export const invitationWarning =
  "Invited browsers can control all Hosts added to this WebUI. Keep the invitation code private.";

export function ReverseProxy({
  scope,
  port,
  ipv4Addresses,
  onChange,
  t,
}: {
  scope: ListenScope;
  port?: number;
  ipv4Addresses: string[];
  onChange: (scope: ListenScope) => void;
  t: Translate;
}) {
  const addresses =
    scope === "loopback" ? ["127.0.0.1"] : [...new Set(ipv4Addresses)];
  return (
    <>
      <fieldset className="flex min-w-0 flex-wrap gap-x-5 gap-y-2">
        <legend className="mb-2 font-medium">{t("Reverse proxy")}</legend>
        {(["loopback", "all_ipv4"] as const).map((value) => (
          <label key={value} className="flex items-center gap-2">
            <Radio
              name="reverse-proxy"
              checked={scope === value}
              onChange={() => onChange(value)}
            />
            {t(value === "loopback" ? "Same machine" : "Another machine")}
          </label>
        ))}
      </fieldset>
      {port === undefined ? (
        <Status>{t("Checking")}</Status>
      ) : (
        <>
          <Text>
            {t(
              "Forward to this address. Keep the Host header, enable WebSockets for /ws and limit access to a trusted LAN or VPN.",
            )}
          </Text>
          {addresses.map((address) => (
            <CopyValue
              key={address}
              value={`http://${address}:${port}`}
              label="Copy URL"
              t={t}
            />
          ))}
          {addresses.length === 0 && (
            <code className="select-text font-mono text-sm">{`http://<IP>:${port}`}</code>
          )}
        </>
      )}
      {scope === "all_ipv4" && (
        <Warning>
          {t(
            "The WebUI accepts connections on all IPv4 addresses. Traffic to the forwarding address uses HTTP, so allow only the reverse proxy in the firewall.",
          )}
        </Warning>
      )}
    </>
  );
}

export function LocalHostAccess({
  installing = false,
  host,
  t,
}: {
  installing?: boolean;
  host: WebSetupHost & { connectionScope?: string };
  t: Translate;
}) {
  return (
    <>
      {t(
        installing
          ? invitationWarning
          : "Every browser registered with this WebUI can control this Host.",
      )}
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

export function LingerWarning({
  env,
  hostName,
  t,
  onCheck,
  busy,
}: {
  env: WebSetupStatus;
  hostName: string;
  t: Translate;
  onCheck: () => void;
  busy: boolean;
}) {
  if (!env.linger || env.linger === "enabled") return null;
  const command = env.lingerCommand;
  return (
    <Warning>
      <p>
        {t(
          env.linger === "disabled"
            ? "The WebUI will stop when you sign out. Run this command in a terminal on {hostName} to keep it running after you sign out. You can also set this up later."
            : "The WebUI may stop after you sign out. Run this command in a terminal on {hostName} to keep it running after you sign out. You can also set this up later.",
        ).replace("{hostName}", () => hostName)}
      </p>
      {command && <CopyValue value={command} label="Copy command" t={t} />}
      <Button variant="outline" disabled={busy} onClick={onCheck}>
        {t("Check again")}
      </Button>
    </Warning>
  );
}

export function ForegroundWarning({
  serve,
  hostName,
  required,
  t,
}: {
  serve?: WebSetupTailscaleStatus;
  hostName: string;
  required?: boolean;
  t: Translate;
}) {
  if (!serve?.foregroundOnlyOnTarget) return null;
  return (
    <Warning>
      <p>{t("This forwarding will stop when you close the terminal.")}</p>
      {required && (
        <p className="font-semibold">
          {t("Switch to background forwarding (--bg) to install the WebUI.")}
        </p>
      )}
      {serve.recommendedCommand && (
        <>
          <p>
            {t("Run this command in a terminal on {hostName}.").replace(
              "{hostName}",
              () => hostName,
            )}
          </p>
          <CopyValue
            value={serve.recommendedCommand}
            label="Copy command"
            t={t}
          />
        </>
      )}
    </Warning>
  );
}
