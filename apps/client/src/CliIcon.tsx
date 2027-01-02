import { createContext, useContext, useState, type ReactNode } from "react";
import { useCurrentIconDefinition, useHostIcon } from "./cli-icon-images.ts";
import { Bot } from "lucide-react";
import type { CliSummary } from "@iori/protocol";

export const CliIconHost = createContext("");

// Bundled names only select local assets. User icons come from Host bytes.
const assets = import.meta.glob<string>(
  "../third-party/cli-icons/*.{svg,png}",
  { eager: true, query: "?url", import: "default" },
);

function useCliIcon(cli: CliSummary, size: number, hostKey?: string) {
  const contextHost = useContext(CliIconHost);
  const host = hostKey ?? contextHost;
  const current = useCurrentIconDefinition(host, cli);
  const icon = current.icon;
  const hostLight = useHostIcon(
    host,
    icon?.source === "host" ? icon.light : undefined,
  );
  const hostDark = useHostIcon(
    host,
    icon?.source === "host" ? icon.dark : undefined,
  );
  const light =
    icon?.source === "host"
      ? hostLight
      : assets[`../third-party/cli-icons/${icon?.light}`];
  const dark =
    (icon?.source === "host"
      ? hostDark
      : assets[`../third-party/cli-icons/${icon?.dark}`]) ?? light;
  const [failed, setFailed] = useState<string>();
  const source = `${light}\0${dark}`;
  const loading =
    icon?.source === "host" &&
    (hostLight === undefined || (!!icon.dark && hostDark === undefined));
  const frame = { width: size, height: size };
  if (loading)
    return {
      fallback: false,
      node: <span className="cli-icon" style={frame} aria-hidden="true" />,
    };
  if (!light || failed === source)
    return {
      fallback: true,
      node: (
        <span className="cli-icon" style={frame} aria-hidden="true">
          <Bot size={size} className="size-full" />
        </span>
      ),
    };
  return {
    fallback: false,
    node: (
      <span className="cli-icon" style={frame} aria-hidden="true">
        <img
          onError={() => setFailed(source)}
          className="cli-icon-light"
          src={light}
          width={size}
          height={size}
          alt=""
        />
        <img
          onError={() => setFailed(source)}
          className="cli-icon-dark"
          src={dark ?? light}
          width={size}
          height={size}
          alt=""
        />
      </span>
    ),
  };
}

/** Unknown/custom CLIs use the incumbent Bot icon, distinct from a shell. */
export function CliIcon({
  cli,
  size = 16,
  hostKey,
}: {
  cli: CliSummary;
  size?: number;
  hostKey?: string;
}) {
  return useCliIcon(cli, size, hostKey).node;
}

/**
 * The CLI icon followed by inline details. The shared Bot icon cannot identify
 * a CLI, so only that fallback also shows the CLI name as text.
 */
export function CliIconWithFallbackName({
  cli,
  name,
  size = 16,
  hostKey,
  children,
}: {
  cli: CliSummary;
  name: string;
  size?: number;
  hostKey?: string;
  children?: ReactNode;
}) {
  const { node, fallback } = useCliIcon(cli, size, hostKey);
  return (
    <span className="flex min-w-0 items-start gap-1">
      <span
        className="flex h-lh shrink-0 items-center"
        title={name}
        {...(!fallback && { role: "img", "aria-label": name })}
      >
        {node}
      </span>
      <span className="min-w-0 flex-1">
        {fallback && name}
        {fallback && children && "\u00a0· "}
        {children}
      </span>
    </span>
  );
}
