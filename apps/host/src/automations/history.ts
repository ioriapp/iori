import { MAX_FRAME_BYTES, type AutomationRun } from "@iori/protocol";

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

export function historyPage(rows: Iterable<AutomationRun>, limit: number) {
  const runs: AutomationRun[] = [];
  let contentBytes = 0;
  for (let run of rows) {
    // Reserve the response envelope and cursor for a possible following page.
    const overhead = bytes({ ok: true, result: { runs: [], before: run.id } });
    if (
      runs.length === limit ||
      contentBytes + overhead + bytes(run) > MAX_FRAME_BYTES
    ) {
      if (runs.length) return { runs, before: runs.at(-1)!.id };
      // A single unusually large Forge title must not hide older entries.
      if (run.issue) run = { ...run, issue: { ...run.issue, title: "…" } };
      if (overhead + bytes(run) > MAX_FRAME_BYTES)
        throw new Error("Automation run exceeds the frame size");
    }
    runs.push(run);
    contentBytes += bytes(run) + 1;
  }
  return { runs };
}
