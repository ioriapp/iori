export function externalEditorSshViewKey(hostKey: string) {
  return `external-editor-ssh:${hostKey}`;
}

export function validateSshDestination(
  raw: string,
):
  | "empty"
  | "invalid"
  | "password"
  | { ok: true; value: string; recommendAlias: boolean } {
  const value = raw.trim();
  if (!value) return "empty";
  if (value.includes("://")) return "invalid";
  const at = value.indexOf("@");
  if (at !== -1 && value.slice(0, at).includes(":")) return "password";
  const match =
    /^(?:(?!-)[a-zA-Z0-9._-]+@)?((?!-)[a-zA-Z0-9._-]+|\[[a-fA-F0-9:.]+\])(?::([0-9]+))?$/.exec(
      value,
    );
  if (!match) return "invalid";
  const [, host, port] = match;
  const ipv6 = host.startsWith("[");
  if (ipv6 && !URL.canParse(`http://${host}/`)) return "invalid";
  if (port && (Number(port) < 1 || Number(port) > 65535)) return "invalid";
  return {
    ok: true,
    value,
    recommendAlias: ipv6 || (port !== undefined && Number(port) !== 22),
  };
}

export function normalizeInstallerSshDestination(raw?: string) {
  if (!raw) return undefined;
  const address = raw.trim().replace(/^ssh:\/\//i, "");
  if (address !== address.trim()) return undefined;
  const result = validateSshDestination(address);
  return typeof result === "string" ? undefined : result.value;
}
