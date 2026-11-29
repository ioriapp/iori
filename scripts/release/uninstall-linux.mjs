import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { quote, removalScript } from "./uninstall-posix.mjs";
const run = promisify(execFile);
export async function prepareUnregister(unit) {
  const { stdout } = await run("systemctl", [
    "--user",
    "is-enabled",
    unit,
  ]).catch((error) => {
    if (error.stdout?.trim() === "disabled") return error;
    throw error;
  });
  return {
    remove: () => run("systemctl", ["--user", "disable", unit]),
    restore: async () => {
      if (stdout.trim() === "enabled")
        await run("systemctl", ["--user", "enable", unit]);
    },
  };
}
export async function launchRemoval(request) {
  const { unit } = request;
  const script = removalScript(
    request,
    `unit_file=$(systemctl --user show -p FragmentPath --value ${quote(unit)}) || exit
systemctl --user stop ${quote(unit)} || exit`,
    'rm -f -- "$unit_file" || exit\nsystemctl --user daemon-reload || exit',
  );
  // The OS shell is outside the files being removed; no copied runtime remains.
  await run("systemd-run", [
    "--user",
    "--quiet",
    "--collect",
    `--unit=iori-host-uninstall-${request.id}`,
    "--property=Type=exec",
    "sh",
    "-c",
    script,
  ]);
}
