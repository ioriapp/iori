import { formatTerminalNumber } from "./terminal-disambiguation.ts";

export function TerminalNumber({ value }: { value?: number }) {
  if (value === undefined) return null;
  return (
    <span className="shrink-0 whitespace-nowrap tabular-nums">
      {" "}
      {formatTerminalNumber(value)}
    </span>
  );
}
