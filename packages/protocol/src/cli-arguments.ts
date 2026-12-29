// Validation and both launch paths must agree on where a Bash comment starts.
function scanArguments(
  source: string,
  shell: string | undefined,
  comment?: (start: number, end: number) => void,
) {
  if (
    !shell ||
    ![
      "bash",
      "git-bash",
      "zsh",
      "sh",
      "dash",
      "fish",
      "cmd",
      "powershell",
    ].includes(shell)
  )
    return false;
  const cmd = shell === "cmd";
  const powershell = shell === "powershell";
  const bash = shell === "bash" || shell === "git-bash";
  let wordStart = true;
  let quote = "";
  let ansi = false;
  const expansions: { end: string; quote: string }[] = [];
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const next = source[i + 1];
    if (!quote && expansions.at(-1)?.end === char) {
      quote = expansions.pop()!.quote;
      wordStart = false;
      continue;
    }
    if (bash && !quote && !expansions.length && wordStart && char === "#") {
      const newline = source.indexOf("\n", i);
      comment?.(i, newline < 0 ? source.length : newline);
      if (newline < 0) return false;
      i = newline;
      continue;
    }
    // An escaped separator belongs to its word. A line continuation
    // disappears before Bash splits the command into words.
    if (bash && !quote && char === "\\" && next === "\n") {
      i++;
      continue;
    }
    wordStart = !quote && " \t\n;|&<>".includes(char!);
    if (cmd && char === "\\") {
      let end = i + 1;
      while (source[end] === "\\") end++;
      if (source[end] === '"' && (end - i) % 2) end++;
      i = end - 1;
    } else if (
      cmd
        ? !quote && char === "^"
        : powershell
          ? quote !== "'" && char === "`"
          : char === "\\" && (quote !== "'" || ansi || shell === "fish")
    ) {
      i++;
    } else if (char === quote) {
      if (powershell && next === quote) i++;
      else {
        quote = "";
        ansi = false;
      }
    } else if (!quote && (char === '"' || (char === "'" && !cmd))) {
      quote = char;
    } else if (!quote && !cmd && !powershell && char === "$" && next === "'") {
      quote = "'";
      ansi = true;
      i++;
    } else if (
      !cmd &&
      quote !== "'" &&
      ((!quote && char === "(") ||
        (char === "$" && next === "(") ||
        (char === "$" && next === "{") ||
        (!powershell && char === "`"))
    ) {
      // Leave compound syntax to the shell for validation. At launch,
      // preserve its contents and resume comment scanning after it.
      if (!comment) return false;
      if (char === "$") i++;
      expansions.push({
        end: source[i] === "{" ? "}" : source[i] === "(" ? ")" : source[i]!,
        quote,
      });
      quote = "";
    }
  }
  return !!quote;
}

export function hasUnclosedQuote(
  source: string,
  shell: string | undefined,
): boolean {
  return scanArguments(source, shell);
}

export function stripBashComments(source: string, shell: string): string {
  if ((shell !== "bash" && shell !== "git-bash") || !source.includes("#"))
    return source;
  let result = "";
  let start = 0;
  scanArguments(source, shell, (from, to) => {
    result += source.slice(start, from);
    start = to;
  });
  return result + source.slice(start);
}
