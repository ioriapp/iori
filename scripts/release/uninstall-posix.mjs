import { homedir } from "node:os";
import { join } from "node:path";
export const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";

// The bundled Node runtime is already gone. Send one JSON string per line,
// passing the path via ARGV so awk keeps literal backslashes and newlines.
const removeBackupEntries = String.raw`for entry do
  rm -rf -- "$entry" >/dev/null || LC_ALL=C awk 'BEGIN {
    for (i = 1; i < 32; i++) escape[sprintf("%c", i)] = sprintf("\\u%04x", i)
    escape["\""] = "\\\""
    escape["\\"] = "\\\\"
    printf "\""
    for (i = 1; i <= length(ARGV[1]); i++) {
      c = substr(ARGV[1], i, 1)
      printf "%s", (c in escape ? escape[c] : c)
    }
    print "\""
    exit
  }' "$entry" || exit 1
done`;

export function removalScript(request, stop, removeRegistration) {
  const { status, receipt, bundle, storage, backups } = request;
  const result = (phase, stage) =>
    JSON.stringify({
      hostKey: request.hostKey,
      status: {
        ...status,
        phase,
        ...(stage ? { stage, reason: "uninstall" } : {}),
        completed: [
          ...status.completed,
          ...(stage !== "stop" ? ["stop"] : []),
          ...(phase === "succeeded" || stage === "data" ? ["program"] : []),
          ...(phase === "succeeded" && status.deleteData ? ["data"] : []),
        ],
      },
    });
  const failedResult = (stage) =>
    quote(result("failed", stage).slice(0, -2) + ',"failedPaths":[') +
    '"$failed_paths"' +
    quote("]}}");
  const recordFailure = (folder) =>
    `failed_paths="$failed_paths$separator"${quote(JSON.stringify(folder))};separator=,`;
  const removeFolders = (folders) =>
    folders
      .map(
        (folder) =>
          `rm -rf -- ${quote(folder)} || { ${recordFailure(folder)}; }`,
      )
      .join("\n");
  const cleanupBackups =
    status.deleteData || !backups.length
      ? ""
      : `for folder in ${backups.map(quote).join(" ")}; do
  [ -d "$folder" ] || continue
  failures=$(find "$folder" -mindepth 1 -maxdepth 1 ! -name database -exec sh -c ${quote(removeBackupEntries)} sh {} +) || listing_failed=true
  while IFS= read -r failure; do
    [ -n "$failure" ] || continue
    failed_paths="$failed_paths$separator$failure";separator=,
  done <<EOF
$failures
EOF
done`;
  return `umask 077
result=${quote(result("failed", "stop"))}
stopping=true
finish() { if [ "$stopping" = true ]; then printf '%s' ${quote(JSON.stringify(JSON.parse(result("failed", "stop")).status))} > ${quote(request.statusFile + ".tmp")} && mv -- ${quote(request.statusFile + ".tmp")} ${quote(request.statusFile)}; fi; printf '%s' "$result" > ${quote(receipt + ".tmp")} && mv -- ${quote(receipt + ".tmp")} ${quote(receipt)}; }
trap finish EXIT
${stop}
stopping=false
result=${quote(result("failed", "program"))}
rm -f -- ${quote(join(homedir(), ".local/bin/iori-host"))} || exit
${removeRegistration}
failed_paths=;separator=;listing_failed=false
${removeFolders([bundle, join(storage, "terminal-daemon"), join(storage, "team-command-bin"), join(storage, "browser-preview", "runtime")])}
${cleanupBackups}
if [ -n "$failed_paths" ] || [ "$listing_failed" = true ]; then result=${failedResult("program")};exit 1;fi
${status.deleteData ? `result=${quote(result("failed", "data"))}\n${removeFolders([storage, ...backups])}\nif [ -n "$failed_paths" ]; then result=${failedResult("data")};exit 1;fi` : ""}
result=${quote(result("succeeded"))}
`;
}
