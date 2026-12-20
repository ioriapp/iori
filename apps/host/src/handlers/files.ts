import { handleFileManage } from "../files-manage.ts";
import { FilePutFailure } from "../files-writing.ts";
import { isZipMethod, zipError } from "../files-zip.ts";
import {
  isGitWriteMethod,
  type GitWriteMethod,
  isFilesManageMethod,
  isFilesTransferMethod,
  type FilesManageMethod,
  type FilesTransferMethod,
  type ReadMethod,
} from "@iori/protocol";
import { workspaceFilesMatcher } from "../workspace-files.ts";
import { handleFileRead } from "../files-reading.ts";
import { handleGitWrite } from "../git-write.ts";
import { handleGitRead } from "../git-reading.ts";
import { ReadingFailure } from "../reading-failure.ts";
import {
  matchesMethod,
  type HostServices,
  type RequestContext,
  type MethodRequest,
} from "./context.ts";
import { sendStreamResponse, responseError } from "../host-transport.ts";

export async function handleFiles(
  { fileUploads, fileZips, store }: HostServices,
  { session, stream, signal }: RequestContext,
  request: MethodRequest<
    FilesManageMethod | FilesTransferMethod | GitWriteMethod | ReadMethod
  >,
): Promise<void> {
  if (
    matchesMethod(request, isFilesManageMethod) ||
    matchesMethod(request, isFilesTransferMethod)
  ) {
    try {
      if (request.method === "files.put.session")
        await fileZips.session(session.publicKey, request.params.sessionId);
      const result = matchesMethod(request, isFilesManageMethod)
        ? await handleFileManage(request)
        : matchesMethod(request, isZipMethod)
          ? await fileZips.request(session.publicKey, request)
          : await fileUploads.request(
              session.publicKey,
              request.method,
              request.params,
            );
      await sendStreamResponse(stream, { ok: true, result });
    } catch (error) {
      await sendStreamResponse(
        stream,
        responseError(
          isZipMethod(request.method)
            ? zipError(error)
            : error instanceof FilePutFailure
              ? error.code
              : "put_failed",
        ),
      );
    }
    return;
  }
  try {
    if (matchesMethod(request, isGitWriteMethod)) {
      const result = await handleGitWrite(request, signal);
      if (
        ["git.createCommit", "git.pull", "git.fetch", "git.push"].includes(
          request.method,
        )
      )
        void store.workspaceIndex?.refresh(request.params.root, false);
      await sendStreamResponse(stream, { ok: true, result });
      return;
    }
    const result = request.method.startsWith("files.")
      ? await handleFileRead(request.method, request.params, signal, (root) =>
          workspaceFilesMatcher(store, root),
        )
      : await handleGitRead(request.method, request.params, signal);
    await sendStreamResponse(stream, { ok: true, result });
  } catch (error) {
    if (signal?.aborted) return;
    await sendStreamResponse(
      stream,
      responseError(
        error instanceof ReadingFailure ? error.code : "internal_error",
      ),
    );
  }
}
