import { startHost as start } from "../../../../../apps/host/src/host.ts";
import { webFixture } from "../../webui.ts";

export async function startHost(addon, service) {
  const { options } = await webFixture(process.env.XDG_DATA_HOME);
  return start(addon, service, undefined, options);
}
