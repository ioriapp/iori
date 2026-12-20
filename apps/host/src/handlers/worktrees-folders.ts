import { projectSuggestions } from "../cli/external-sessions.ts";
import { notifyWorkspaceFilesChanged } from "../reading-watch.ts";
import { workspacePaths } from "../worktree-ports.ts";
import { worktreeOptions } from "../worktree-creation.ts";
import type { Event, Response } from "@iori/protocol";
import { browseFolders, createFolder, WorkspaceError } from "../workspace.ts";
import type { HostServices, MethodRequest, RequestContext } from "./context.ts";
import { sendStreamResponse, responseError } from "../host-transport.ts";

export async function handleWorkspaces(
  host: HostServices,
  context: RequestContext,
  request: MethodRequest<
    `workspace.${string}` | `worktrees.${string}` | `folders.${string}`
  >,
): Promise<void> {
  const { store, events, workspaces, worktreeCreator, worktreeRemover } = host;
  const { session, operation, stream } = context;
  let mutationEvent: Event | undefined;
  let response: Response<unknown>;
  switch (request.method) {
    case "workspace.files.get":
    case "workspace.files.set": {
      const { workspacePath } = await workspacePaths(
        request.params.path,
        request.method === "workspace.files.get"
          ? store.workspaceIndex
          : undefined,
      );
      if (request.method === "workspace.files.get") {
        response = {
          ok: true,
          result: {
            workspacePath,
            exclude: store.workspaceFiles(workspacePath),
          },
        };
      } else {
        const mutation = store.saveWorkspaceFiles(
          operation,
          workspacePath,
          request.params.exclude,
        );
        response = mutation.response;
        if (mutation.changed && mutation.response.ok)
          mutationEvent = {
            type: "workspace.files.changed",
            workspacePath,
            settings: mutation.response.result,
          };
      }
      break;
    }
    case "workspace.commands.get":
    case "workspace.commands.set": {
      const { workspacePath, isGit } = await workspacePaths(
        request.params.path,
        request.method === "workspace.commands.get"
          ? store.workspaceIndex
          : undefined,
      );
      if (request.method === "workspace.commands.get") {
        response = {
          ok: true,
          result: store.workspaceCommands(workspacePath, isGit),
        };
      } else {
        const mutation = store.saveWorkspaceCommands(
          operation,
          workspacePath,
          isGit,
          request.params,
        );
        response = mutation.response;
        if (mutation.changed && mutation.response.ok) {
          mutationEvent = {
            type: "workspace.commands.changed",
            workspacePath,
            settings: mutation.response.result,
          };
          if (isGit && request.params.setupCommand !== undefined)
            events.publish({ type: "forge.settings.changed" });
        }
      }
      break;
    }
    case "workspace.commands.run": {
      const paths = await workspacePaths(request.params.cwd);
      response = await host.terminalManager.runWorkspaceCommand(
        operation,
        paths,
        request.params.commandId,
      );
      break;
    }
    case "workspace.commands.restart":
    case "workspace.commands.stop":
      response = await host.terminalManager.changeWorkspaceCommand(
        operation,
        request.params.terminalId,
        request.method === "workspace.commands.restart",
      );
      break;
    case "worktrees.preview":
    case "worktrees.cleanup":
      try {
        const cleanup = request.method === "worktrees.cleanup";
        response = {
          ok: true,
          result: await worktreeRemover.preview(
            request.params.path,
            cleanup,
            cleanup && request.params.includeAll === true,
          ),
        };
      } catch {
        response = responseError("git_failed");
      }
      break;
    case "worktrees.remove":
      try {
        response = {
          ok: true,
          result: await worktreeRemover.remove(operation, request.params),
        };
        mutationEvent = { type: "folders.changed" };
      } catch {
        response = responseError("git_failed");
      }
      break;
    case "worktrees.options":
      try {
        response = {
          ok: true,
          result: await worktreeOptions(request.params.path).then(
            (options) => ({
              ...options,
              setupCommand: store.worktreeSetupCommand(options.mainPath),
            }),
          ),
        };
      } catch {
        response = responseError("git_failed");
      }
      break;
    case "worktrees.create":
      response = {
        ok: true,
        result: await worktreeCreator.create(
          operation,
          request.params.path,
          request.params.name,
          request.params.baseBranch,
          request.params.setupCommand,
        ),
      };
      mutationEvent = { type: "folders.changed" };
      break;
    case "worktrees.creation":
      response = {
        ok: true,
        result: {
          creation: await worktreeCreator.status({
            clientPublicKey: session.publicKey,
            operationId: request.params.creationId,
          }),
        },
      };
      break;
    case "folders.suggestions":
      try {
        const { sessions } = await host.terminalManager.externalSessions(
          { limit: 100 },
          context.signal,
        );
        response = {
          ok: true,
          result: sessions.length
            ? projectSuggestions(
                sessions,
                (await workspaces.history()).folders,
                request.params.limit ?? 20,
              )
            : { folders: [] },
        };
      } catch {
        response = { ok: true, result: { folders: [] } };
      }
      break;
    case "folders.browse":
    case "folders.create":
      try {
        response = {
          ok: true,
          result:
            request.method === "folders.browse"
              ? await browseFolders(request.params.path)
              : await createFolder(
                  request.params.parentPath,
                  request.params.name,
                ),
        };
      } catch (error) {
        response = responseError(
          error instanceof WorkspaceError ? error.code : "internal_error",
        );
      }
      break;
    case "folders.history":
      response = {
        ok: true,
        result: await workspaces.history(request.params.priorityPath),
      };
      break;
    case "folders.open": {
      const mutation = await workspaces.open(operation, request.params.path);
      response = mutation.response;
      if (mutation.changed) mutationEvent = { type: "folders.changed" };
      break;
    }
    case "folders.sidebar.reorder": {
      const mutation = workspaces.reorderSidebar(
        operation,
        request.params.paths,
      );
      response = mutation.response;
      if (mutation.changed) mutationEvent = { type: "folders.changed" };
      break;
    }
    case "folders.sidebar.remove": {
      const mutation = workspaces.removeSidebarTarget(
        operation,
        request.params.path,
      );
      response = mutation.response;
      if (mutation.changed) mutationEvent = { type: "folders.changed" };
      break;
    }
    default:
      return request satisfies never;
  }
  try {
    await sendStreamResponse(stream, response);
  } finally {
    if (mutationEvent) {
      events.publish(mutationEvent);
      if (mutationEvent.type === "workspace.files.changed")
        notifyWorkspaceFilesChanged(mutationEvent.workspacePath);
    }
  }
}
