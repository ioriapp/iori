/** Local to one active CLI. Never send the signature in a notification. */
export type RepeatedOutputTracker = {
  lastOutputAt: number;
  pendingSignature?: string;
  repetitions?: number;
  repeatingSince?: number;
};

export type RepeatedOutputSample = {
  lines: string[];
  lastOutputAt: number;
  now: number;
};

export type RepeatedOutputResult = {
  tracker: RepeatedOutputTracker;
  repeating: boolean;
  repeatingSince?: number;
};

// A poll can land on any line of the next copy of a scrolling block.
function blockSignature(block: string[]): string {
  let signature = block.join("\n");
  for (let i = 1; i < block.length; i++) {
    const rotation = block.slice(i).concat(block.slice(0, i)).join("\n");
    if (rotation < signature) signature = rotation;
  }
  return signature;
}

const blankOrSpinner = /^[\s\u2800-\u28ff|/\\.·-]*$/u;
const footerStart =
  /^(?:[>›❯](?:\s.*)?|[╭┌]?[─━═]+[╮┐]?|\? for shortcuts|esc to (?:interrupt|cancel))$/iu;

function repeatedTail(lines: string[]) {
  // A TUI can keep a prompt, hints and a model/status bar below the output.
  // Only skip a recognizable footer: even one new output line ends a loop.
  const limit = Math.max(0, lines.length - 6);
  for (let end = lines.length; end >= limit; end--) {
    if (end < lines.length) {
      const line = lines[end]!.trim();
      if (!footerStart.test(line) && !line.includes(" · ")) continue;
    }
    while (end > 0 && blankOrSpinner.test(lines[end - 1]!.trim())) end--;
    const match = repeatedBlock(lines, end);
    if (match) return match;
  }
}

function repeatedBlock(lines: string[], end: number) {
  const maxSize = Math.min(24, end, Math.floor(lines.length / 4));
  for (let size = 2; size <= maxSize; size++) {
    let start = end - size;
    while (start > 0 && lines[start - 1] === lines[start - 1 + size]) start--;
    // Include a trailing separator if it also separates the earlier copies.
    let stop = end;
    while (stop < lines.length && lines[stop] === lines[stop - size]) stop++;
    const repetitions = Math.floor((stop - start) / size);
    if (repetitions < 4) continue;
    const block = lines.slice(end - size, end);
    // Reject the shortest period as a whole. Longer multiples could make a
    // short progress message appear to cross the length threshold.
    const content = block
      .map((line) => line.trim())
      .filter((line) => !blankOrSpinner.test(line));
    if (new Set(content).size < 2 || [...content.join("")].length < 100) return;
    return { pendingSignature: blockSignature(block), repetitions };
  }
}

export function evaluateRepeatedOutput(
  prev: RepeatedOutputTracker | undefined,
  sample: RepeatedOutputSample,
): RepeatedOutputResult {
  const { lastOutputAt, lines, now } = sample;
  const match =
    !prev || lastOutputAt > prev.lastOutputAt ? repeatedTail(lines) : undefined;
  if (!match) return { tracker: { lastOutputAt }, repeating: false };
  const tracker = { lastOutputAt, ...match };
  if (
    prev?.pendingSignature !== match.pendingSignature ||
    match.repetitions < (prev.repetitions ?? 0)
  )
    return { tracker, repeating: false };
  const repeatingSince = prev.repeatingSince ?? now;
  return {
    tracker: { ...tracker, repeatingSince },
    repeating: true,
    repeatingSince,
  };
}
