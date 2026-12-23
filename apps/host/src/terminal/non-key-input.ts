export function isNonKeyTerminalInput(data: string): boolean {
  // Match one complete mouse, focus or terminal query report at the current position.
  const report =
    /\u001b\[(?:<\d+;\d+;\d+[Mm]|M[\s\S]{3}|\d+;\d+;\d+M|[IO]|[?>][\d;]+c|\??\d+;\d+R|0n)/uy;
  while (report.test(data)) {
    if (report.lastIndex === data.length) return true;
  }
  return false;
}
