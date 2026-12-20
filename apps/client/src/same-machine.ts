import type { HostInfo } from "./native.ts";

export function isSameMachineConnection({
  localHostKey,
  host,
}: {
  localHostKey?: string;
  host: Pick<HostInfo, "publicKey" | "connectionScope">;
}) {
  return (
    (localHostKey !== undefined && localHostKey === host.publicKey) ||
    host.connectionScope === "loopback"
  );
}
