import { ProtocolValidationError, type Response } from "@iori/protocol";
import type { HostServices, MethodRequest, RequestContext } from "./context.ts";
import { sendStreamResponse } from "../host-transport.ts";

export async function handleTeams(
  host: HostServices,
  context: RequestContext,
  request: MethodRequest<"team.handoff" | `teams.${string}`>,
): Promise<void> {
  const { store } = host;
  const { operation, stream } = context;
  let response: Response<unknown>;
  switch (request.method) {
    case "teams.handoffCandidate":
      response = host.teamManager.handoffCandidate(
        request.params.conversationId,
      );
      break;
    case "team.handoff":
      response = await host.teamManager.handoff(operation, request.params);
      break;
    case "teams.boards":
      response = { ok: true, result: host.teamManager.boards() };
      break;
    case "teams.board":
      response = {
        ok: true,
        result: await host.teamManager.board(request.params.cwd),
      };
      break;
    case "teams.records":
      response = { ok: true, result: host.teamManager.records(request.params) };
      break;
    case "teams.task.history":
      response = {
        ok: true,
        result: await host.teamManager.taskHistory(
          request.params.taskId,
          request.params.childId,
        ),
      };
      break;
    case "teams.task.events":
    case "teams.task.content":
    case "teams.task.imageRead":
    case "teams.task.search":
    case "teams.storage.info":
    case "teams.storage.retention.preview":
    case "teams.storage.retention.set":
    case "teams.storage.delete.preview":
    case "teams.storage.delete":
      try {
        response = { ok: true, result: await taskRequest(host, request) };
      } catch (error) {
        if (!(error instanceof ProtocolValidationError)) throw error;
        response = {
          ok: false,
          error: { code: error.code, message: error.message },
        };
      }
      break;
    case "teams.children":
      response = {
        ok: true,
        result: host.teamManager.listChildren(request.params),
      };
      break;
    case "teams.child.stop":
      response = await host.teamManager.stopChild(
        operation,
        request.params.childId,
      );
      break;
    case "teams.model.replace": {
      const replacement = request.params.automations?.length
        ? await host.automationManager.replaceModels(operation, request.params)
        : store.teamOperation(operation, request.method, request.params);
      if (replacement.ok && !("conflicts" in replacement.result)) {
        host.teamManager?.conditionsChanged();
        if (replacement.result.automations.length)
          host.events.publish({ type: "automation.changed" });
      }
      response = replacement;
      break;
    }
    case "teams.list":
    case "teams.read":
    case "teams.versions.list":
    case "teams.version.read":
      response = store.teamOperation(operation, request.method, request.params);
      break;
    case "teams.create":
    case "teams.save":
    case "teams.memo":
    case "teams.restore":
    case "teams.duplicate":
    case "teams.hidden.set":
    case "teams.delete":
    case "teams.settings":
      response = store.teamOperation(operation, request.method, request.params);
      if (response.ok) host.teamManager?.conditionsChanged();
      break;
    default:
      return request satisfies never;
  }
  await sendStreamResponse(stream, response);
}

async function taskRequest(
  host: HostServices,
  request: MethodRequest<
    | "teams.task.events"
    | "teams.task.content"
    | "teams.task.imageRead"
    | "teams.task.search"
    | `teams.storage.${string}`
  >,
) {
  const { store } = host;
  switch (request.method) {
    case "teams.task.events":
      return host.teamManager.taskEvents(request.params);
    case "teams.task.content":
      return store.readTaskContent(request.params.taskId, request.params);
    case "teams.task.imageRead":
      return store.readTaskAttachmentImage(
        request.params.taskId,
        request.params,
      );
    case "teams.task.search":
      return store.searchTaskContent(request.params.taskId, request.params);
    case "teams.storage.info":
      return store.getStorageInfo();
    case "teams.storage.retention.preview":
      return store.previewStorageRetention(request.params);
    case "teams.storage.delete.preview":
      return store.previewStorageDelete(request.params);
    case "teams.storage.retention.set":
    case "teams.storage.delete": {
      const result =
        request.method === "teams.storage.retention.set"
          ? await store.setStorageRetention(request.params)
          : await store.deleteStorage(request.params);
      host.events.publish({ type: "teams.storage.changed" });
      return result;
    }
  }
}
