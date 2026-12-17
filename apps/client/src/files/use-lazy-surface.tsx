import { useEffect, useState } from "react";
import { ReadingError } from "../reading/ReadingError.tsx";
import { ReadingLoading } from "../reading/ReadingStates.tsx";

// Load once per pane, so a thread shares one loading indicator and one retry.
// Keep a successful import across file changes. Retry only the failed import.
export function useLazySurface<T>(
  load: () => Promise<T>,
  needed: boolean,
  t: (key: string) => string,
) {
  const [Surface, setSurface] = useState<T | null>();
  useEffect(() => {
    if (!needed || Surface !== undefined) return;
    let active = true;
    void load().then(
      (component) => {
        if (active) setSurface(() => component);
      },
      () => {
        if (active) setSurface(null);
      },
    );
    return () => {
      active = false;
    };
  }, [load, needed, Surface]);

  const fallback =
    !needed || Surface ? null : Surface === null ? (
      <ReadingError
        retryLabel={t("Retry")}
        onRetry={() => setSurface(undefined)}
      >
        {t("Could not read this.")}
      </ReadingError>
    ) : (
      <ReadingLoading label={t("Loading")} />
    );
  return { Surface, fallback };
}

export const loadIssueMarkdown = () =>
  import("../issues/IssueMarkdown.tsx").then((module) => module.IssueMarkdown);
