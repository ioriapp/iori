import { useCallback, useEffect, useRef, useState } from "react";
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
  localPortMode,
  refreshForwardedPorts,
  unforwardPort,
  useForwardedPorts,
} from "./port-forward.ts";

type Props = {
  hosts: HostInfo[];
  connectedHosts: string[];
  localHostKey?: string;
  assignedPort?: { name: string; port: number; hostKey: string };
  t: (key: string) => string;
};

const countLabel = (key: string, count: number) =>
  key.replace("{count}", String(count));

export function PortForwardPopover({
  hosts,
  connectedHosts,
  localHostKey,
  assignedPort,
  t,
}: Props) {
  const forwarded = useForwardedPorts();
  const canPortForward = portForwardingSupported();
  const availableHosts = hosts.filter(
    (host) =>
      connectedHosts.includes(host.publicKey) &&
      localPortMode({ canPortForward, host, localHostKey }) === "forward",
  );
  const [open, setOpen] = useState(false);
  const [selectedHostKey, setSelectedHostKey] = useState("");
  const [port, setPort] = useState("");
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [listStatus, setListStatus] = useState<"loading" | "loaded" | "error">(
    "loading",
  );
  const refreshing = useRef(false);
  const selectedHost = availableHosts.some(
    (host) => host.publicKey === selectedHostKey,
  )
    ? selectedHostKey
    : (availableHosts[0]?.publicKey ?? "");
  const rows = forwarded.filter((item) =>
    hosts.some((host) => host.publicKey === item.hostKey),
  );
  const enabled = availableHosts.length > 0;
  const showHostNames = hosts.length > 1;

  const refresh = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    setListStatus("loading");
    try {
      await refreshForwardedPorts();
      setListStatus("loaded");
    } catch {
      setListStatus("error");
    } finally {
      refreshing.current = false;
    }
  }, []);
  // Existing forwards can outlive a change to the Host's connection scope.
  const canRefresh = canPortForward && connectedHosts.length > 0;
  useEffect(() => {
    if (canRefresh) void refresh();
  }, [canRefresh, refresh]);

  // A temporary disconnect keeps the tunnels and their stop buttons visible;
  // only the manual form needs a connected, capable Host.
  if (!enabled && rows.length === 0 && !assignedPort) return null;

  const hostName = (hostKey: string) =>
    hosts.find((host) => host.publicKey === hostKey)?.hostName ?? "";
  const hostLabel = (hostKey: string) =>
    connectedHosts.includes(hostKey)
      ? showHostNames
        ? hostName(hostKey)
        : ""
      : `${hostName(hostKey)} · ${t("Disconnected")}`;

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
        if (next) void refresh();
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
            <span className="min-w-0 flex-1 text-xs text-foreground tabular-nums [overflow-wrap:anywhere]">
              {hostLabel(assignedPort.hostKey) && (
                <span className="block text-2xs text-muted-foreground">
                  {hostLabel(assignedPort.hostKey)}
                </span>
              )}
              {t("{name} allocation: {range} (IORI_PORT)")
                .replace(
                  "{range}",
                  `${assignedPort.port}–${assignedPort.port + 9}`,
                )
                .replace("{name}", () => assignedPort.name)}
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
            {showHostNames && availableHosts.length === 1 && (
              <p className="mt-1 mb-0 text-muted-foreground [overflow-wrap:anywhere]">
                {hostName(selectedHost)}
              </p>
            )}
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
            {listStatus === "error" && (
              <div
                className="flex items-center justify-between gap-2 text-status-failed-text"
                role="alert"
              >
                <span>{t("Could not load forwarded ports.")}</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void refresh()}
                >
                  {t("Retry")}
                </Button>
              </div>
            )}
            {rows.length === 0 ? (
              listStatus === "loading" ? (
                <p role="status" className="m-0 text-muted-foreground">
                  {t("Loading")}
                </p>
              ) : (
                listStatus === "loaded" && (
                  <p className="m-0 text-muted-foreground">
                    {t("No forwarded ports")}
                  </p>
                )
              )
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {rows.map((item) => {
                  const key = `${item.hostKey}:${item.remotePort}`;
                  const label = hostLabel(item.hostKey);
                  return (
                    <li
                      className="flex min-w-0 items-center gap-2 rounded-md px-1 py-1 hover:bg-accent/40"
                      key={key}
                    >
                      <div className="min-w-0 flex-1">
                        {label && (
                          <div
                            className="truncate text-2xs text-muted-foreground"
                            title={label}
                          >
                            {label}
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
