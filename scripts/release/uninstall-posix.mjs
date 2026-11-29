import { homedir } from "node:os";
import { join } from "node:path";
export const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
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
failed_paths=;separator=
${removeFolders([bundle, join(storage, "terminal-daemon"), join(storage, "team-command-bin")])}
${backups.map((folder) => `if [ -d ${quote(folder)} ]; then find ${quote(folder)} -mindepth 1 -maxdepth 1 ! -name database -exec rm -rf -- {} + || { ${recordFailure(folder)}; }; fi`).join("\n")}
if [ -n "$failed_paths" ]; then result=${failedResult("program")};exit 1;fi
${status.deleteData ? `result=${quote(result("failed", "data"))}\n${removeFolders([storage, ...backups])}\nif [ -n "$failed_paths" ]; then result=${failedResult("data")};exit 1;fi` : ""}
result=${quote(result("succeeded"))}
`;
}
