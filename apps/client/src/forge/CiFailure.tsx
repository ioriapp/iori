import { translator } from "../i18n.ts";
import type { ForgeReadFailure } from "@iori/protocol";
import { ForgeFailure, type ForgeRecovery } from "./ForgeFailure.tsx";

const names = {
  ci: {
    state: "ci-failed",
    action: "ci-retry",
    message: "Could not read the CI.",
  },
  log: {
    state: "ci-log-failed",
    action: "ci-log-retry",
    message: "Could not read the log.",
  },
  earlier: {
    state: "ci-log-earlier-failed",
    action: "ci-log-earlier-retry",
    message: "Could not read the earlier log.",
  },
  "rerun-all": {
    state: "ci-failed",
    action: "ci-retry",
    message: "Could not rerun the workflow.",
  },
  "rerun-failed": {
    state: "ci-failed",
    action: "ci-retry",
    message: "Could not rerun the failed jobs.",
  },
  cancel: {
    state: "ci-failed",
    action: "ci-retry",
    message: "Could not request cancellation of the workflow.",
  },
};

export type CiFailureSubject = keyof typeof names;

export function CiFailure({
  subject,
  failure,
  locale,
  recovery,
  form,
  className,
}: {
  subject: CiFailureSubject;
  failure?: ForgeReadFailure;
  locale: string;
  recovery: ForgeRecovery;
  /** In place of the content, above the content kept, or in a log line. */
  form: "notice" | "line" | "inline";
  className?: string;
}) {
  const t = translator(locale);
  return (
    <ForgeFailure
      form={form}
      state={names[subject].state}
      retryAction={names[subject].action}
      subject={t(names[subject].message)}
      write={
        subject === "cancel" ||
        subject === "rerun-failed" ||
        subject === "rerun-all"
      }
      failure={failure}
      locale={locale}
      recovery={recovery}
      className={className}
    />
  );
}
