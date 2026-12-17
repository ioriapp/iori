// Verification builds only. Read window.ioriStartupTimings() in the page being
// measured. No storage, logging, network reporting or user-provided labels.
type Section =
  | "web.hello"
  | "client.initial"
  | "host.connect"
  | "notification.focus"
  | "notification.open"
  | "terminal.list"
  | "folders.priority"
  | "folders.history"
  | "workspace.layout"
  | "terminal.open";

type Timing = {
  section: Section;
  attempt: number;
  start: number;
  duration: number;
  success: boolean;
  count?: number;
};

function createTiming() {
  const entries: Timing[] = [];
  let attempt = 1;
  Object.defineProperty(window, "ioriStartupTimings", {
    value: () => entries.map((entry) => ({ ...entry })),
  });
  return {
    begin() {
      attempt++;
    },
    measure(section: Section) {
      const start = performance.now();
      const current = attempt;
      return (success: boolean, count?: number) => {
        if (entries.length === 256) entries.shift();
        entries.push({
          section,
          attempt: current,
          start,
          duration: performance.now() - start,
          success,
          ...(count === undefined ? {} : { count }),
        });
      };
    },
  };
}

export const startupTiming =
  import.meta.env?.VITE_IORI_STARTUP_TIMING === "1"
    ? createTiming()
    : undefined;

export function timeStartupRequest<T>(section: Section, result: Promise<T>) {
  const done = startupTiming?.measure(section);
  if (done)
    void result.then(
      () => done(true),
      () => done(false),
    );
  return result;
}
