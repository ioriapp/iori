// Startup arguments are a shell fragment. Validate only clear quote mistakes.
// Expansions and compound constructs need the user's shell to interpret them.
export function hasUnclosedQuote(
  source: string,
  shell: string | undefined,
): boolean {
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
  let quote = "";
  let ansi = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const next = source[i + 1];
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
      return false;
    }
  }
  return !!quote;
}
