import type { HostServices, MethodRequest, RequestContext } from "./context.ts";
import { sendStreamResponse } from "../host-transport.ts";

export async function handleBrowserPreview(
  host: Pick<HostServices, "browserPreview">,
  context: Pick<RequestContext, "stream"> & {
    session: Pick<RequestContext["session"], "publicKey">;
  },
  request: MethodRequest<`browserPreview.${string}`>,
) {
  const manager = host.browserPreview;
  const installation = manager.installation;
  const respond = (result: unknown) =>
    sendStreamResponse(context.stream, { ok: true, result });
  switch (request.method) {
    case "browserPreview.status":
      return respond(await installation.read());
    case "browserPreview.install":
      return respond(await installation.install(request.params));
    case "browserPreview.recheck":
      return respond(await installation.install());
    case "browserPreview.setAllowNoSandbox":
      return respond(await installation.setAllow(request.params.allow));
    case "browserPreview.cancelInstall":
      return respond(await installation.cancel());
    case "browserPreview.uninstall":
      return respond(await manager.uninstall(request.params.force));
    case "browserPreview.clearData":
      return respond(await manager.clearData(request.params.worktreePath));
    case "browserPreview.probePorts":
      return respond(await manager.probePorts(request.params.worktreePath));
    case "browserPreview.allowOrigin": {
      const { sessionId, origin, scope } = request.params;
      manager.allow(context.session.publicKey, sessionId, origin, scope);
      return respond({ ok: true });
    }
    case "browserPreview.setDefaultAgentPermission":
      return respond(
        installation.setDefaultAgentPermission(request.params.permission),
      );
    case "browserPreview.shareInfo":
      return respond(
        manager.shareInfo(context.session.publicKey, request.params.sessionId),
      );
    case "browserPreview.startShare":
      return respond(
        manager.startShare(context.session.publicKey, request.params),
      );
    case "browserPreview.stopShare":
      manager.stopShare(request.params.shareId, "user_stopped");
      return respond({ ok: true });
    default:
      return request satisfies never;
  }
}
