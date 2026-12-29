import type {
  ForgePrMethod,
  ForgePrParams,
  PrPreview,
  ForgePrResults,
  ForgePrView,
  Request,
  Response,
} from "@iori/protocol";
import type { HostStore } from "./store.ts";
import type { ForgeDetection } from "./forge/adapters.ts";
import { forgeReadFailure } from "./forge/failure.ts";
import {
  createPullRequestWithResult,
  pullRequestDestination,
  PullRequestFailure,
  PullRequestInputFailure,
} from "./forge/pull-requests.ts";
import { repositoryMainPath } from "./repository-git-settings.ts";
import { collectGit } from "./git-process.ts";

const previewCommitLimit = 50;

async function preview(
  path: string,
  remote: string,
  base: string,
  signal?: AbortSignal,
): Promise<PrPreview> {
  const git = async (...args: string[]) =>
    (await collectGit(path, args, signal)).stdout.toString("utf8");
  const [subject, status, paths] = await Promise.all([
    git("log", "-1", "--format=%s"),
    git("status", "--porcelain=v1", "-z", "-uall"),
    git(
      "ls-tree",
      "--full-tree",
      "-r",
      "--name-only",
      "-z",
      "HEAD",
      "--",
      ...["", ".github/", ".forgejo/", ".gitea/", "docs/"].flatMap((folder) =>
        ["PULL_REQUEST_TEMPLATE.md", "pull_request_template.md"].map(
          (name) => folder + name,
        ),
      ),
    ),
  ]);
  const entries = status.split("\0").filter(Boolean);
  let uncommitted = 0;
  for (let i = 0; i < entries.length; i++) {
    uncommitted++;
    if (/^[RC]/u.test(entries[i]!)) i++;
  }
  const templatePath = paths.split("\0")[0];
  const result: PrPreview = {
    base,
    subject: subject.trim(),
    uncommitted,
    template: templatePath
      ? await git("cat-file", "blob", "HEAD:" + templatePath)
      : undefined,
  };
  for (const ref of [
    "refs/remotes/" + remote + "/" + base,
    "refs/heads/" + base,
  ]) {
    const id = await git(
      "rev-parse",
      "--verify",
      "--end-of-options",
      ref + "^{commit}",
    ).catch(() => undefined);
    if (!id) continue;
    const [commits, files] = await Promise.all([
      git(
        "log",
        "-n",
        String(previewCommitLimit + 1),
        "--format=%h %s",
        id.trim() + "..HEAD",
        "--",
      ),
      git(
        "diff",
        "--no-ext-diff",
        "--name-only",
        "-z",
        id.trim() + "...HEAD",
        "--",
      ),
    ]);
    const rows = commits.trimEnd().split("\n").filter(Boolean);
    return {
      ...result,
      ...(rows.length > previewCommitLimit ? { commitsTruncated: true } : {}),
      changes: files.split("\0").length - 1,
      commits: rows.slice(0, previewCommitLimit).map((line) => ({
        hash: line.split(" ")[0]!,
        subject: line.slice(line.indexOf(" ") + 1),
      })),
    };
  }
  return result;
}

async function readPr(
  path: string,
  redetect: boolean,
  store: HostStore,
  detection: ForgeDetection,
  signal?: AbortSignal,
  previewBase?: string,
  ready?: ForgePrParams["forge.pr.ready"],
): Promise<ForgePrView> {
  const destination = await pullRequestDestination(path, store, signal);
  const { currentBranch } = destination;
  if (destination.reason)
    return { canCreate: false, currentBranch, reason: destination.reason };
  const { target } = destination;
  try {
    const adapter = await detection.resolve(
      target.origin,
      signal,
      redetect,
      true,
    );
    if (!adapter?.prDetail || !adapter.prBranches)
      return { canCreate: false, currentBranch, reason: "unsupported" };
    const repository = { store, mainPath: await repositoryMainPath(path) };
    const pr = await adapter.prDetail(
      target,
      target.branch,
      repository,
      signal,
    );
    const canReady =
      pr?.state === "draft" &&
      Boolean(adapter.readyPr) &&
      (adapter.id !== "forgejo" || /^(?:WIP|Draft):\s*\S/iu.test(pr.title));
    if (ready) {
      if (
        !canReady ||
        !pr ||
        pr.number !== ready.number ||
        pr.url !== ready.url ||
        !adapter.readyPr
      )
        throw new PullRequestFailure("Unsupported draft");
      await adapter.readyPr(target, pr, repository, signal);
      return { currentBranch, canCreate: false, canReady: true };
    }
    if (pr?.state === "open" || pr?.state === "draft")
      return { pr, currentBranch, canCreate: false, canReady };
    const { defaultBranch, branches } = await adapter.prBranches(
      target,
      repository,
      signal,
    );
    const isDefault =
      currentBranch === defaultBranch || target.branch === defaultBranch;
    return {
      pr,
      currentBranch,
      defaultBranch,
      preview: isDefault
        ? undefined
        : await preview(
            path,
            destination.remote,
            previewBase && branches.includes(previewBase)
              ? previewBase
              : defaultBranch,
            signal,
          ).catch(() => undefined),
      branches: branches.filter(
        (branch) => branch !== currentBranch && branch !== target.branch,
      ),
      canCreate: !isDefault && Boolean(adapter.pullRequests),
      reason: isDefault ? "default_branch" : undefined,
    };
  } catch (error) {
    if (error instanceof PullRequestFailure) throw error;
    throw new PullRequestFailure(
      "Forge unavailable",
      forgeReadFailure(error, target.origin, `${target.owner}/${target.repo}`),
    );
  }
}

export async function answerForgePr(
  request: Extract<Request, { method: ForgePrMethod }>,
  store: HostStore,
  detection: ForgeDetection,
  signal?: AbortSignal,
): Promise<Response<ForgePrResults[ForgePrMethod]>> {
  try {
    if (request.method === "forge.pr") {
      const { path, redetect } = request.params;
      return {
        ok: true,
        result: await readPr(
          path,
          redetect ?? false,
          store,
          detection,
          signal,
          request.params.previewBase,
        ),
      };
    }
    if (request.method === "forge.pr.ready") {
      const result = await readPr(
        request.params.path,
        false,
        store,
        detection,
        signal,
        undefined,
        request.params,
      );
      if (!result.canReady) throw new PullRequestFailure("Unsupported draft");
      return { ok: true, result: { ready: true } };
    }
    const { path, ...input } = request.params;
    return {
      ok: true,
      result: await createPullRequestWithResult(
        path,
        input,
        store,
        detection,
        signal,
      ),
    };
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof PullRequestFailure && error.forge)
      return { ok: false, error: { code: "read_failed", forge: error.forge } };
    if (request.method === "forge.pr")
      return { ok: false, error: { code: "read_failed" } };
    // Git and Forge write failures may contain remote messages or credentials;
    // PullRequestFailure messages are already stripped of credentials (same as `iori pr create`).
    const message =
      error instanceof PullRequestInputFailure ||
      error instanceof PullRequestFailure
        ? error.message
        : "Could not create the Pull request. Check the push remote and Forge access.";
    return { ok: false, error: { code: "git_failed", message } };
  }
}
