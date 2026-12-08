import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Copy, EthernetPort, ExternalLink, Unplug } from "lucide-react";
import { Button } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./components/ui/popover.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";
import { native, portForwardingSupported, type HostInfo } from "./native.ts";
import {
  forwardPort,
  hostSupportsPortForwarding,
  refreshForwardedPorts,
  unforwardPort,
  useForwardedPorts,
} from "./port-forward.ts";

type Props = {
  hosts: HostInfo[];
  connectedHosts: string[];
  assignedPort?: { name: string; port: number };
  t: (key: string) => string;
};

const countLabel = (key: string, count: number) =>
  key.replace("{count}", String(count));

export function PortForwardPopover({
  hosts,
  connectedHosts,
  assignedPort,
  t,
}: Props) {
  const forwarded = useForwardedPorts();
  const availableHosts = portForwardingSupported()
    ? hosts.filter(
        (host) =>
          connectedHosts.includes(host.publicKey) &&
          hostSupportsPortForwarding(host),
      )
    : [];
  const [open, setOpen] = useState(false);
  const [selectedHostKey, setSelectedHostKey] = useState("");
  const [port, setPort] = useState("");
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const selectedHost = availableHosts.some(
    (host) => host.publicKey === selectedHostKey,
  )
    ? selectedHostKey
    : (availableHosts[0]?.publicKey ?? "");
  const rows = forwarded.filter((item) =>
    hosts.some((host) => host.publicKey === item.hostKey),
  );
  const enabled = availableHosts.length > 0;
  const showHostNames =
    availableHosts.length > 1 ||
    new Set(rows.map((item) => item.hostKey)).size > 1;

  useEffect(() => {
    if (enabled) void refreshForwardedPorts().catch(() => undefined);
  }, [enabled]);

  // A temporary disconnect keeps the tunnels and their stop buttons visible;
  // only the manual form needs a connected, capable Host.
  if (!enabled && rows.length === 0 && !assignedPort) return null;

  const hostName = (hostKey: string) =>
    hosts.find((host) => host.publicKey === hostKey)?.hostName ?? "";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !selectedHost) return;
    const value = port.trim();
    const number = Number(value);
    if (!/^\d+$/u.test(value) || number < 1 || number > 65535) {
      setFormError(t("Enter a port from 1 to 65535."));
      return;
    }
    setBusy(true);
    setFormError(undefined);
    try {
      await forwardPort(selectedHost, number);
      setPort("");
    } catch {
      setFormError(
        t("Could not forward the port. Check the connection and try again."),
      );
    } finally {
      setBusy(false);
    }
  };

  const openInBrowser = async (localPort: number) => {
    setActionError(undefined);
    try {
      await native.openUrl(`http://127.0.0.1:${localPort}`);
    } catch {
      setActionError(t("Could not open this link."));
    }
  };

  const copyAddress = async (localPort: number) => {
    setActionError(undefined);
    try {
      await native.clipboardWrite(`127.0.0.1:${localPort}`);
    } catch {
      setActionError(t("Could not copy the address."));
    }
  };

  const copyAssignedPort = async (value: number) => {
    setActionError(undefined);
    try {
      await native.clipboardWrite(String(value));
    } catch {
      setActionError(t("Could not copy the port."));
    }
  };

  const stop = async (hostKey: string, remotePort: number) => {
    const key = `${hostKey}:${remotePort}`;
    setActionError(undefined);
    setStopping(key);
    try {
      await unforwardPort(hostKey, remotePort);
    } catch {
      setActionError(t("Could not stop forwarding the port."));
    } finally {
      setStopping(undefined);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setFormError(undefined);
        setActionError(undefined);
        if (next) void refreshForwardedPorts().catch(() => undefined);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-[1.125rem] gap-1.5 rounded-sm px-1.5 text-[length:inherit] font-normal text-muted-foreground aria-expanded:border-primary/55 aria-expanded:bg-primary/6"
          aria-label={
            rows.length
              ? countLabel(t("Forwarded ports ({count})"), rows.length)
              : t("Ports")
          }
          title={
            rows.length
              ? countLabel(t("Forwarded ports ({count})"), rows.length)
              : t("Ports")
          }
        >
          <EthernetPort size={14} aria-hidden="true" />
          <span>
            {rows.length
              ? countLabel(t("Ports ({count})"), rows.length)
              : t("Ports")}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[25rem] max-w-[calc(100vw-1.25rem)] gap-0 overflow-hidden rounded-lg border border-border bg-popover p-0 text-xs shadow-md motion-reduce:animate-none"
        side="top"
        align="end"
        collisionPadding={10}
        sideOffset={10}
      >
        {assignedPort && (
          <div
            className={
              enabled || rows.length > 0 || Boolean(actionError)
                ? "flex items-center justify-between gap-2 border-b border-border-subtle px-4 py-2"
                : "flex items-center justify-between gap-2 px-4 py-2"
            }
            data-iori-port-allocation="true"
          >
            <span className="min-w-0 flex-1 truncate text-xs text-foreground tabular-nums">
              {t("{name} allocation: {range} (IORI_PORT)")
                .replace("{name}", assignedPort.name)
                .replace(
                  "{range}",
                  `${assignedPort.port}–${assignedPort.port + 9}`,
                )}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("Copy IORI_PORT")}
              title={t("Copy IORI_PORT")}
              data-iori-action="copy-iori-port"
              onClick={() => void copyAssignedPort(assignedPort.port)}
            >
              <Copy aria-hidden="true" />
            </Button>
          </div>
        )}
        {enabled && (
          <div className="border-b border-border-subtle px-4 pt-3 pb-2.5">
            <h2 className="m-0 font-heading text-sm font-semibold text-foreground">
              {t("Forward a port")}
            </h2>
            <form className="mt-2 flex items-center gap-1.5" onSubmit={submit}>
              {availableHosts.length > 1 && (
                <Select
                  value={selectedHost}
                  onValueChange={(value) => {
                    setSelectedHostKey(value);
                    setFormError(undefined);
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="h-8 min-w-0 flex-1"
                    aria-label={t("Host")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {availableHosts.map((host) => (
                      <SelectItem value={host.publicKey} key={host.publicKey}>
                        {host.hostName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Input
                className="h-8 min-w-0 flex-1 tabular-nums"
                value={port}
                onChange={(event) => {
                  setPort(event.target.value);
                  setFormError(undefined);
                }}
                aria-label={t("Port number")}
                aria-invalid={formError ? true : undefined}
                placeholder={t("Port number")}
                inputMode="numeric"
                autoComplete="off"
              />
              <Button type="submit" size="default" pending={busy}>
                {t("Forward")}
              </Button>
            </form>
            {formError && (
              <p
                className="mt-1.5 mb-0 text-xs text-status-failed-text"
                role="alert"
              >
                {formError}
              </p>
            )}
          </div>
        )}
        {(enabled || rows.length > 0 || Boolean(actionError)) && (
          <div className="max-h-[min(24rem,calc(100vh-10rem))] overflow-y-auto px-4 py-3">
            <h2 className="m-0 mb-2 font-heading text-sm font-semibold text-foreground">
              {t("Forwarded ports")}
            </h2>
            {rows.length === 0 ? (
              <p className="m-0 text-muted-foreground">
                {t("No forwarded ports")}
              </p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {rows.map((item) => {
                  const key = `${item.hostKey}:${item.remotePort}`;
                  return (
                    <li
                      className="flex min-w-0 items-center gap-2 rounded-md px-1 py-1 hover:bg-accent/40"
                      key={key}
                    >
                      <div className="min-w-0 flex-1">
                        {showHostNames && (
                          <div
                            className="truncate text-2xs text-muted-foreground"
                            title={hostName(item.hostKey)}
                          >
                            {hostName(item.hostKey)}
                          </div>
                        )}
                        <div className="flex min-w-0 items-baseline gap-1.5 tabular-nums">
                          <span className="shrink-0 text-muted-foreground">
                            :{item.remotePort}
                          </span>
                          <span
                            className="shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          >
                            →
                          </span>
                          <span className="min-w-0 truncate text-foreground">
                            127.0.0.1:{item.localPort}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-none items-center gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("Open in browser")}
                          title={t("Open in browser")}
                          onClick={() => void openInBrowser(item.localPort)}
                        >
                          <ExternalLink aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("Copy address")}
                          title={t("Copy address")}
                          onClick={() => void copyAddress(item.localPort)}
                        >
                          <Copy aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("Stop forwarding")}
                          title={t("Stop forwarding")}
                          pending={stopping === key}
                          onClick={() =>
                            void stop(item.hostKey, item.remotePort)
                          }
                        >
                          <Unplug aria-hidden="true" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {actionError && (
              <p
                className="mt-2 mb-0 text-xs text-status-failed-text"
                role="alert"
              >
                {actionError}
              </p>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
