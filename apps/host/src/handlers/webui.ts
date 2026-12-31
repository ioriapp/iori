import { parseResult, type WebUiMethod } from "@iori/protocol";
import type { HostServices, MethodRequest, RequestContext } from "./context.ts";
import { sendStreamResponse, writeStreamFrame } from "../host-transport.ts";
import { ReleaseFailure } from "../maintenance/release.ts";
import { WebUiFailure } from "../webui/service.ts";
import type { WebUiManager } from "../webui/manager.ts";

type WebRequest = MethodRequest<WebUiMethod>;
function perform(web: WebUiManager, request: WebRequest) {
  switch (request.method) {
    case "webUi.status":
      return web.status();
    case "webUi.tailscale.status":
      return web.tailscale();
    case "webUi.setup":
      return web.setup(request.params);
    case "webUi.changeUrl":
      return web.changeUrl(request.params);
    case "webUi.start":
    case "webUi.stop":
    case "webUi.restart":
      return web.control(request.method);
    case "webUi.update":
      return web.update(request.params.version);
    case "webUi.uninstall":
      return web.uninstall(request.params.deleteData);
    case "webUi.host.add":
      return web.addHost(request.params.expectedPublicKey);
    case "webUi.invite.create":
      return web.browser("invite_create");
    case "webUi.invite.status":
      return web.browser("invite_status", request.params.id);
    case "webUi.invite.cancel":
      return web.browser("invite_cancel", request.params.id);
    case "webUi.browsers.list":
      return web.browser("browsers_list");
    case "webUi.browsers.revoke":
      return web.browser("browser_revoke", request.params.id);
    default:
      return request satisfies never;
  }
}
export async function handleWebUi(
  { webUi }: HostServices,
  { stream }: RequestContext,
  request: WebRequest,
) {
  let result;
  try {
    result = parseResult(request.method, await perform(webUi, request));
  } catch (error) {
    if (!(error instanceof WebUiFailure || error instanceof ReleaseFailure))
      throw error;
    const code =
      error instanceof WebUiFailure && error.restored === false
        ? "rollback_failed"
        : error instanceof ReleaseFailure
          ? error.reason
          : error.code;
    await writeStreamFrame(stream, { ok: false, error: { code } });
    await stream.finish();
    return;
  }
  await sendStreamResponse(stream, { ok: true, result });
}
