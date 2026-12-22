import type { SnippetMethod } from "@iori/protocol";
import { sendStreamResponse } from "../host-transport.ts";
import type { HostServices, MethodRequest, RequestContext } from "./context.ts";

export async function handleSnippets(
  host: HostServices,
  { operation, stream }: RequestContext,
  request: MethodRequest<SnippetMethod>,
): Promise<void> {
  const { store, events } = host;
  switch (request.method) {
    case "snippet.list":
      return sendStreamResponse(stream, {
        ok: true,
        result: { snippets: store.snippets() },
      });
    case "snippet.save": {
      const response = store.saveSnippet(operation, request.params);
      if (response.ok && "snippet" in response.result)
        events.publish({ type: "snippets.changed" });
      return sendStreamResponse(stream, response);
    }
    case "snippet.delete": {
      const { id } = request.params;
      if (store.deleteSnippet(id)) events.publish({ type: "snippets.changed" });
      return sendStreamResponse(stream, { ok: true, result: { id } });
    }
    default:
      return request satisfies never;
  }
}
