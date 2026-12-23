import type { ILink, Terminal } from "@xterm/xterm";
import type { OpenFile } from "../workspace-panel.tsx";
import type { ReadingTransport } from "../reading/transport.ts";
import { parseLocalhostUrl } from "../port-forward.ts";

export type PathCandidate = {
  text: string;
  path: string;
  start: number;
  end: number;
  line?: number;
  endLine?: number;
  column?: number;
  localPort?: boolean;
};

const pathPosition = /:(\d+)(?::(\d+))?(?:-(\d+)(?::\d+)?)?$/u;

function bareLocalPort(value: string) {
  return (
    /^(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d+$/iu.test(value) &&
    parseLocalhostUrl(value) !== null
  );
}

/** Classify OSC 8 and ordinary URLs by destination. */
export function terminalUrlKind(value: string, productWeb: boolean) {
  if (productWeb && bareLocalPort(value)) return "local";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    // A local address stays local even when its port cannot be forwarded.
    if (productWeb && parseLocalhostUrl(`${url.protocol}//${url.hostname}`))
      return "local";
    return "external";
  } catch {
    return;
  }
}

/** Quotes delimit paths containing spaces; bare paths end at terminal prose punctuation. */
export function pathCandidates(
  text: string,
  productWeb = false,
): PathCandidate[] {
  const result: PathCandidate[] = [];
  // Quotes following prose/punctuation delimit paths, but apostrophes in
  // ASCII words (I've, it's) stay part of the word.
  const tokens =
    /(?<![A-Za-z0-9])(?:"([^"\r\n]+)"|'([^'\r\n]+)'|`([^`\r\n]+)`)|([^\s<>"`|()\[\]{}'（）「」『』【】〈〉《》〔〕［］｛｝‘’“”]+(?:(?<=[A-Za-z0-9])'[A-Za-z0-9]+)*)/gu;
  for (const match of text.matchAll(tokens)) {
    const quoted = match[1] ?? match[2] ?? match[3];
    const raw = quoted ?? match[4]!;
    const value = raw.replace(/[.,;!?:]+$/u, "");
    if (/^[a-z][a-z\d+.-]*:\/\//iu.test(value)) continue;
    const start = match.index + match[0].indexOf(raw);
    const add = (value: string) => {
      const suffix = pathPosition.exec(value);
      const path = suffix ? value.slice(0, suffix.index) : value;
      if (
        !path ||
        path === "." ||
        path === ".." ||
        path === "/" ||
        path === "\\"
      )
        return;
      result.push({
        text: value,
        path,
        start,
        end: start + value.length,
        ...filePosition(suffix),
      });
    };
    add(value);
    // Japanese punctuation can also be part of a real filename. Resolve the
    // complete candidate first, then try the prose-free version.
    const withoutPunctuation = value.replace(/[。、]+$/u, "");
    if (quoted === undefined && withoutPunctuation !== value)
      add(withoutPunctuation);
    // Keep Japanese filenames intact; try a prose-free prefix only if the
    // complete filename does not exist. Both go in the same Host request.
    const prefix =
      /^(.*(?:\.[a-zA-Z0-9]+(?=[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}])|[/\\](?=[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}][^/\\.]*$)))/u.exec(
        value,
      )?.[1];
    if (quoted === undefined && prefix) add(prefix);
  }
  if (productWeb) {
    // Match a whole token. A port inside another URL or path is not a link.
    // Ask the Host about both the existing file:line candidate and the literal
    // name before treating it as a link to a local port.
    for (const match of text.matchAll(/\S+/gu)) {
      const raw = match[0];
      const token = raw.replace(
        /^[("'`<（「『【“‘]+|[)"'`>）」』】”’.,;!?。、]+$/gu,
        "",
      );
      if (!bareLocalPort(token)) continue;
      const start = match.index + raw.indexOf(token);
      if (
        result.some(
          (other) => other.start < start && other.end >= start + token.length,
        )
      )
        continue;
      result.push({
        text: token,
        path: token,
        start,
        end: start + token.length,
        localPort: true,
      });
    }
  }
  return result;
}

function filePosition(match: RegExpExecArray | null) {
  const line = Number(match?.[1]);
  if (!Number.isSafeInteger(line) || line < 1) return;
  const column = Number(match?.[2]);
  const endLine = Number(match?.[3]);
  return {
    line,
    ...(Number.isSafeInteger(column) && column > 0 ? { column } : {}),
    ...(Number.isSafeInteger(endLine) && endLine >= line ? { endLine } : {}),
  };
}

export function parseFileUri(
  uri: string,
):
  | { path: string; line?: number; endLine?: number; column?: number }
  | undefined {
  let url: URL;
  let path: string;
  try {
    url = new URL(uri);
    if (url.protocol !== "file:") return;
    path = decodeURIComponent(url.pathname);
  } catch {
    return;
  }
  // The URI authority is not a network share. A decoded UNC path must not
  // cause the Host to look up a file on another machine either.
  if (path.includes("\0") || /^[/\\]{2}/u.test(path)) return;
  if (/^\/[A-Za-z]:\//u.test(path)) path = path.slice(1);

  let position = filePosition(
    /^#L(\d+)(?:C(\d+))?(?:-L(\d+)(?:C\d+)?)?$/iu.exec(url.hash) ??
      /^#(\d+)(?::(\d+))?(?:-(\d+)(?::\d+)?)?$/u.exec(url.hash),
  );
  if (!position) {
    const suffix = pathPosition.exec(path);
    if (suffix) {
      position = filePosition(suffix);
      if (position) path = path.slice(0, suffix.index);
    }
  }
  if (!path || path === "/" || path === "." || path === "..") return;
  return { path, ...position };
}

export async function openFileUri(
  uri: string,
  transport: ReadingTransport,
  cwd: () => string,
  open: (file: OpenFile) => void,
): Promise<boolean> {
  const parsed = parseFileUri(uri);
  if (!parsed) return false;
  try {
    const { results } = await transport.request("files.resolve", {
      root: cwd(),
      paths: [parsed.path],
    });
    const file = results[0];
    if (!file?.found) return false;
    open({
      ...file,
      line: parsed.line,
      endLine: parsed.endLine,
      column: parsed.column,
    });
    return true;
  } catch {
    return false;
  }
}

/** Map string offsets back to terminal cells, including wide characters and wrapped rows. */
function logicalLine(terminal: Terminal, y: number) {
  const buffer = terminal.buffer.active;
  let first = y - 1;
  while (first > 0 && buffer.getLine(first)?.isWrapped) first--;
  let last = y - 1;
  while (buffer.getLine(last + 1)?.isWrapped) last++;
  let text = "";
  const cells: { x: number; y: number }[] = [];
  for (let row = first; row <= last; row++) {
    const line = buffer.getLine(row)!;
    for (let col = 0; col < terminal.cols; col++) {
      const cell = line.getCell(col)!;
      if (cell.getWidth() === 0) continue;
      const chars = cell.getChars() || " ";
      for (let i = 0; i < chars.length; i++)
        cells.push({ x: col + 1, y: row + 1 });
      text += chars;
    }
  }
  return { text, cells };
}

/** A path link; a finger tap calls open() directly instead of activate. */
export type PathLink = ILink & { open: () => void; file?: OpenFile };

export function terminalPathLinks(
  terminal: Terminal,
  transport: ReadingTransport,
  cwd: () => string,
  open: (file: OpenFile) => void,
  pointer: {
    opens: (event: MouseEvent) => boolean;
    hover: (event: MouseEvent) => void;
    onLocalPort?: (uri: string) => void;
  },
) {
  // Only the most recently inspected logical line is kept. Tap and hover
  // share its in-flight request as well as the resolved result.
  type Cache = {
    text: string;
    root: string;
    result: Promise<Awaited<ReturnType<typeof resolve>>>;
  };
  let cached: Cache | undefined;
  const resolve = (root: string, candidates: PathCandidate[]) =>
    transport.request("files.resolve", {
      root,
      paths: candidates.map((candidate) => candidate.path),
    });
  const materialize = (
    cells: ReturnType<typeof logicalLine>["cells"],
    candidates: PathCandidate[],
    results: Awaited<ReturnType<typeof resolve>>["results"],
  ): PathLink[] => {
    const found = new Set<number>();
    return candidates.flatMap((candidate, index): PathLink[] => {
      const target = results[index];
      if (found.has(candidate.start)) return [];
      const file = target?.found
        ? {
            ...target,
            line: candidate.line,
            endLine: candidate.endLine,
            column: candidate.column,
          }
        : undefined;
      const openTarget = file
        ? () => open(file)
        : candidate.localPort && pointer.onLocalPort
          ? () => pointer.onLocalPort?.("http://" + candidate.text)
          : undefined;
      if (!openTarget) return [];
      found.add(candidate.start);
      return [
        {
          file,
          text: candidate.text,
          range: {
            start: cells[candidate.start]!,
            end: cells[candidate.end - 1]!,
          },
          activate: (event: MouseEvent) => {
            if (pointer.opens(event)) openTarget();
          },
          hover: pointer.hover,
          open: openTarget,
        },
      ];
    });
  };
  const links = async (y: number): Promise<PathLink[]> => {
    const { text, cells } = logicalLine(terminal, y);
    const candidates = pathCandidates(text, !!pointer.onLocalPort);
    if (!candidates.length) return [];
    const root = cwd();
    if (!cached || cached.text !== text || cached.root !== root) {
      const entry: Cache = { text, root, result: resolve(root, candidates) };
      cached = entry;
      void entry.result.catch(() => {
        if (cached === entry) cached = undefined;
      });
    }
    try {
      const { results } = await cached.result;
      return materialize(cells, candidates, results);
    } catch {
      return materialize(cells, candidates, []);
    }
  };
  return links;
}

// Based on @xterm/addon-web-links (MIT), with Japanese prose boundaries.
// Shared with the desktop addon so touch and pointer use the same boundaries.
export const terminalUrlRegex =
  /https?:[/]{2}[^\s"'!*(){}|\\\^<>`（）「」『』【】〈〉《》〔〕［］｛｝‘’“”]*(?:[^\s"':,.!?{}|\\\^~\[\]`()<>。、（）「」『』【】〈〉《》〔〕［］｛｝‘’“”]|(?<=\[::1)\])/i;

type OscTerminal = {
  _core?: {
    _oscLinkService?: { getLinkData?(id: number): { uri: string } | undefined };
  };
};

// Resolve the actual OSC 8 destination before considering the visible text.
function terminalLinkAt(
  terminal: Terminal,
  clientX: number,
  clientY: number,
  includeLocalPort: boolean,
) {
  const bounds = terminal.element
    ?.querySelector(".xterm-screen")
    ?.getBoundingClientRect();
  if (
    !bounds ||
    clientX < bounds.left ||
    clientX >= bounds.right ||
    clientY < bounds.top ||
    clientY >= bounds.bottom
  )
    return;
  const x =
    Math.floor((clientX - bounds.left) / (bounds.width / terminal.cols)) + 1;
  const y =
    Math.floor((clientY - bounds.top) / (bounds.height / terminal.rows)) +
    terminal.buffer.active.viewportY +
    1;
  const contains = (link: Pick<ILink, "range">) =>
    (y > link.range.start.y ||
      (y === link.range.start.y && x >= link.range.start.x)) &&
    (y < link.range.end.y || (y === link.range.end.y && x <= link.range.end.x));
  // xterm's public buffer cell is its CellData object. urlId and the service
  // resolving it are internal until xterm exposes OSC 8 lookup publicly.
  const cell = terminal.buffer.active
    .getLine(y - 1)
    ?.getCell(x - 1) as unknown as
    { extended?: { urlId?: number } } | undefined;
  const urlId = cell?.extended?.urlId;
  if (urlId) {
    const uri = (
      terminal as unknown as OscTerminal
    )._core?._oscLinkService?.getLinkData?.(urlId)?.uri;
    if (uri) return { uri };
  }
  const { text, cells } = logicalLine(terminal, y);
  let at = cells.length - 1;
  while (at >= 0 && (cells[at]!.y !== y || cells[at]!.x > x)) at--;
  if (at < 0) return;
  for (const match of text.matchAll(
    new RegExp(terminalUrlRegex.source, "gi"),
  )) {
    if (at >= match.index && at < match.index + match[0].length) {
      return { uri: match[0] };
    }
  }
  const candidates = pathCandidates(text, includeLocalPort).filter(
    (candidate) => at >= candidate.start && at < candidate.end,
  );
  if (candidates.length) return { y, contains, candidates };
}

/** Reuse the hover provider's resolved line. OSC 8 destinations override their label. */
export function terminalFileAt(
  terminal: Terminal,
  clientX: number,
  clientY: number,
  paths: ReturnType<typeof terminalPathLinks>,
  transport: ReadingTransport,
  cwd: () => string,
) {
  const link = terminalLinkAt(terminal, clientX, clientY, false);
  if (!link) return;
  if (link.uri !== undefined) {
    if (!parseFileUri(link.uri)) return;
    let target: OpenFile | undefined;
    return openFileUri(link.uri, transport, cwd, (file) => {
      target = file;
    }).then(() => target);
  }
  return paths(link.y).then((items) => items.find(link.contains)?.file);
}

export function localTerminalUrlAt(
  terminal: Terminal,
  clientX: number,
  clientY: number,
) {
  const link = terminalLinkAt(terminal, clientX, clientY, true);
  const uri =
    link?.uri ??
    link?.candidates?.find((candidate) => candidate.localPort)?.text;
  return uri && terminalUrlKind(uri, true) === "local" ? uri : undefined;
}

/** Returns synchronously for URL/plain cells; only filesystem candidates need I/O. */
export function tapTerminalLink(
  terminal: Terminal,
  event: Event,
  paths: ReturnType<typeof terminalPathLinks>,
  openUrl: (url: string) => void,
  openFileUri: (uri: string) => Promise<boolean>,
  productWeb = false,
): boolean | Promise<boolean> {
  const point = event as Event & { pageX: number; pageY: number };
  const link = terminalLinkAt(
    terminal,
    point.pageX - window.scrollX,
    point.pageY - window.scrollY,
    productWeb,
  );
  if (!link) return false;
  if (link.uri !== undefined) {
    const { uri } = link;
    if (parseFileUri(uri)) return openFileUri(uri);
    if (!/^https?:\/\//iu.test(uri) && !(productWeb && bareLocalPort(uri)))
      return false;
    openUrl(uri);
    return true;
  }
  const { candidates, contains, y } = link;
  const activate = (links: PathLink[]) => {
    const link = links.find(contains);
    if (!link) return false;
    link.open();
    return true;
  };
  // Bare words always focus input on touch; pointer links still resolve them.
  if (
    !candidates.some(
      (candidate) => candidate.localPort || /[/\\.~]/u.test(candidate.path),
    )
  )
    return false;
  return paths(y).then(activate);
}
