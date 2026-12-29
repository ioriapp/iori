import { diffLines } from "diff";

// A large rewrite must not block closing the dialog or returning to the draft.
self.onmessage = ({
  data,
}: MessageEvent<{ external: string; local: string }>) => {
  self.postMessage(diffLines(data.external, data.local));
};
