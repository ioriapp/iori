import {
  ForgeAction,
  ForgeFailure,
  ForgeNotice,
  forgeFailureOf,
  type ForgeRecovery,
} from "../forge/ForgeFailure.tsx";
import { cn } from "../lib/utils.ts";
import { ReadError } from "../reading/transport.ts";
import { translator } from "../i18n.ts";

export function issuesUnavailable(error: unknown) {
  return error instanceof ReadError &&
    (error.code === "no_remote" || error.code === "no_forge")
    ? error.code
    : undefined;
}

/** The Issues screen's failures to read the Forge, in the list or the Issue. */
export function IssuesFailure({
  subject,
  error,
  locale,
  recovery,
  form,
  className,
}: {
  subject: "list" | "issue" | "labels";
  error: unknown;
  locale: string;
  recovery: ForgeRecovery;
  /** In place of the content, or above the content kept. */
  form: "notice" | "line";
  className?: string;
}) {
  const t = translator(locale);
  const unavailable = issuesUnavailable(error);
  if (unavailable)
    return (
      <ForgeNotice
        className={cn(form === "line" && "flex-none py-2 text-xs", className)}
      >
        <p>
          {t(
            unavailable === "no_remote"
              ? "No remotes. Add a remote in a Terminal."
              : "This folder's repository has no known forge.",
          )}
        </p>
        {unavailable === "no_forge" && recovery.onOpenWorkspaceSettings && (
          <ForgeAction
            compact={form === "line"}
            data-iori-action="forge-open-workspace-settings"
            onClick={recovery.onOpenWorkspaceSettings}
          >
            {t("Open workspace settings")}
          </ForgeAction>
        )}
      </ForgeNotice>
    );
  return (
    <ForgeFailure
      form={form}
      state="issues-failure"
      retryAction="issues-retry"
      subject={
        subject === "labels"
          ? t("Could not load labels.")
          : subject === "list"
            ? t("Could not read the Issues.")
            : t("Could not read this Issue.")
      }
      failure={forgeFailureOf(error)}
      locale={locale}
      recovery={recovery}
      className={className}
    />
  );
}
