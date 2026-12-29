import type {
  GitDiffInfo,
  GitDiffSearchMatch,
  GitDiffRow,
  GitDiffSource,
  ReadResultByMethod,
  SyntaxSpan,
} from "@iori/protocol";
import { pagesByPriority } from "../reading/paged.ts";
import type { TextRow, TextSource } from "../reading/TextRows.tsx";
import {
  ReadConnectionLost,
  decodeBytes,
  isAbort,
  type ReadingTransport,
} from "../reading/transport.ts";

const PAGE_ROWS = 128;
const CACHE_PAGES = 4;
const PAGE_BYTES = 524_288;

type Page = {
  revision: string;
  rows: GitDiffRow[];
  syntax: Map<number, SyntaxSpan[]>;
  syntaxDone: boolean;
};
type Replacement = [number, number, number];
type Shown = { row: number } | { run: number };

/**
 * A diff read from the Host by row. Unchanged rows far from any change are
 * shown as one omission row until the user expands them.
 */
export class DiffDocument implements TextSource {
  #transport: ReadingTransport;
  #root: string;
  #source: GitDiffSource;
  #changed: () => void;
  #pages = new Map<number, Page>();
  #wanted = { first: 0, last: 0, visibleFirst: 0, visibleLast: 0 };
  #requested = false;
  #indices?: (index: number) => number[];
  #visiblePages: number[] = [];
  #reading = 0;
  #replacements?: Replacement[];
  replacements?: Replacement[];
  /** Pages holding the rows on screen; rows hidden in omissions are not read. */
  #wantedPages: number[] = [];
  #running?: AbortController;
  #opening?: AbortController;
  #locating?: AbortController;
  #syntaxRunning = new Map<number, AbortController>();
  #plainRevision?: string;
  #failed?: number;
  #refreshFailed = false;
  #paused = false;
  #expanded = new Set<number>();
  #omissions: { run: number; row: number; shown: number; hidden: number }[] =
    [];
  revision: string | undefined;
  contentFingerprint?: string;
  /** Changes when rows, omissions or syntax change within the same revision. */
  rowVersion = 0;
  totalRows = 0;
  collapsed: Array<[number, number]> = [];
  hunks: number[] = [];
  patchHunks: Array<{ row: number; fingerprint: string }> = [];
  info?: GitDiffInfo;
  count = 0;
  error: unknown;
  readonly twoColumns: boolean;

  constructor(
    transport: ReadingTransport,
    root: string,
    source: GitDiffSource,
    changed: () => void,
  ) {
    this.#transport = transport;
    this.#root = root;
    this.#source = source;
    this.#changed = changed;
    this.twoColumns = source.kind !== "stage";
  }

  get opening() {
    return Boolean(this.#opening && !this.#opening.signal.aborted);
  }
  get cachedPages() {
    return this.#pages.size;
  }

  /** Resume a retained revision without reopening or reloading its pages. */
  resume(changed: () => void) {
    this.#changed = changed;
    this.#paused = false;
    this.#kick();
  }

  /** Reads the diff again from Git (`refresh`) or takes the Host's current one. */
  open(refresh: boolean) {
    this.#paused = false;
    this.#opening?.abort();
    this.#running?.abort();
    const controller = new AbortController();
    this.#opening = controller;
    void this.#transport
      .request(
        "git.diffOpen",
        {
          root: this.#root,
          source: this.#source,
          refresh,
          initialRowCount: PAGE_ROWS,
        },
        controller.signal,
      )
      .then(async (result) => {
        if (controller.signal.aborted) return;
        if (result.revision !== this.revision) {
          while (result.nextReplacement !== undefined) {
            const more = await this.#transport.request(
              "git.diffOpen",
              {
                root: this.#root,
                source: this.#source,
                replacementStart: result.nextReplacement,
              },
              controller.signal,
            );
            if (controller.signal.aborted) return;
            if (more.revision !== result.revision) {
              this.open(false);
              return;
            }
            result.replacements!.push(...more.replacements!);
            result.nextReplacement = more.nextReplacement;
          }
          const pages = new Map<number, Page>();
          if (result.initialRows?.length)
            pages.set(0, {
              revision: result.revision,
              rows: result.initialRows,
              syntax: new Map(),
              syntaxDone: false,
            });
          // Keep the old revision until its visible pages have replacements.
          while (this.revision) {
            const wanted = this.#pagesFor(result.totalRows, result.collapsed);
            const page = wanted.find((key) => !pages.has(key));
            if (page === undefined) break;
            const data = await this.#readPage(
              page,
              controller.signal,
              result.revision,
            );
            if (controller.signal.aborted) return;
            if (data.revision !== result.revision) {
              this.open(false);
              return;
            }
            pages.set(page, data);
          }
          this.#pages = pages;
        }
        this.#apply(result);
        // The viewport can stay identical across a refresh. Its range
        // callback won't run again for the replacement pages in that case.
        this.error = undefined;
        this.#failed = undefined;
        this.#refreshFailed = false;
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          isAbort(error) ||
          error instanceof ReadConnectionLost
        )
          return;
        this.error = error;
        this.#refreshFailed = true;
      })
      .finally(() => {
        if (this.#opening === controller) this.#opening = undefined;
        if (controller.signal.aborted) return;
        this.#changed();
        this.#kick();
      });
  }

  #apply(result: ReadResultByMethod["git.diffOpen"]) {
    if (result.revision !== this.revision) {
      this.#expanded.clear();
      this.#locating?.abort();
      for (const controller of this.#syntaxRunning.values()) controller.abort();
      this.#syntaxRunning.clear();
    }
    this.revision = result.revision;
    this.contentFingerprint =
      "contentFingerprint" in result &&
      typeof result.contentFingerprint === "string"
        ? result.contentFingerprint
        : undefined;
    this.totalRows = result.totalRows;
    this.info = result.info;
    this.collapsed = result.collapsed;
    this.#replacements = result.replacements;
    this.hunks = result.hunks ?? [];
    this.patchHunks = result.patchHunks ?? [];
    this.#layout();
  }

  /** Visible row indices of each hunk start, mapped across collapsed omissions. */
  shownHunks(): number[] {
    return this.hunks.map((row) => this.#shownIndex(row));
  }

  /** Visible row indices of each Git `@@` patch hunk, in `git.applyHunk` index order. */
  shownPatchHunks(): Array<{
    shownRow: number;
    hunkIndex: number;
    fingerprint: string;
  }> {
    return this.patchHunks.map((hunk, hunkIndex) => ({
      shownRow: this.#shownIndex(hunk.row),
      hunkIndex,
      fingerprint: hunk.fingerprint,
    }));
  }

  /** First loaded changed line number on the new side (for "Open in Files"). */
  firstChangedLine(): number | undefined {
    for (const rawRow of this.hunks) {
      const data = this.#rowData(rawRow);
      if (data?.newLine !== undefined) return data.newLine;
      if (data?.oldLine !== undefined) return data.oldLine;
    }
    return undefined;
  }

  /** Best visible row index for a given file line number among loaded pages. */
  rowIndexForLine(side: "old" | "new", line: number): number | undefined {
    for (const page of this.#pages.values()) {
      if (page.revision !== this.revision) continue;
      for (const item of page.rows) {
        const candidate = side === "old" ? item.oldLine : item.newLine;
        if (candidate === line) return this.#shownIndex(item.row);
      }
    }
    return undefined;
  }

  /** Search monotonically increasing file line numbers without loading all intervening pages. */
  async locateLine(
    side: "old" | "new",
    line: number,
    signal?: AbortSignal,
  ): Promise<number | undefined> {
    this.#locating?.abort();
    const revision = this.revision;
    if (!revision || this.#paused || line < 1 || line > this.totalRows) return;
    const controller = new AbortController();
    this.#locating = controller;
    const request = signal
      ? AbortSignal.any([controller.signal, signal])
      : controller.signal;
    const field = side === "old" ? "oldLine" : "newLine";
    let first = Math.floor((line - 1) / PAGE_ROWS);
    let last = Math.ceil(this.totalRows / PAGE_ROWS) - 1;
    let probe = first;
    let page = probe;
    try {
      while (first <= last) {
        request.throwIfAborted();
        const data =
          this.#pages.get(page) ?? (await this.#readPage(page, request));
        this.#checkRevision(revision, data.revision, request);
        const match = data.rows.find((row) => row[field] === line);
        if (match) {
          if (!this.#pages.has(page)) this.#storePage(page, data);
          const run = this.#runOf(match.row);
          if (run !== undefined) {
            this.#expanded.add(run);
            this.#layout();
          }
          this.#changed();
          return this.#shownIndex(match.row);
        }
        const numbered = data.rows.find((row) => row[field] !== undefined);
        if (!numbered) {
          // A page can consist entirely of changes on the opposite side.
          if (page < last) {
            page += 1;
            continue;
          }
          last = probe - 1;
        } else if (numbered[field]! > line) {
          last = probe - 1;
        } else {
          first = page + 1;
        }
        probe = Math.floor((first + last) / 2);
        page = probe;
      }
    } catch (error) {
      if (!isAbort(error) && !request.aborted) throw error;
    } finally {
      if (this.#locating === controller) this.#locating = undefined;
    }
    return undefined;
  }

  /** Each collapsed run that is not expanded takes one shown row. */
  #layout() {
    this.rowVersion++;
    let hidden = 0;
    this.#omissions = [];
    this.collapsed.forEach(([row, length], run) => {
      if (this.#expanded.has(run)) return;
      const shown = row - hidden;
      hidden += length - 1;
      this.#omissions.push({ run, row, shown, hidden });
    });
    this.count = this.totalRows - hidden;
    this.replacements = (this.#replacements ?? this.#legacyReplacements()).map(
      ([row, deleted, added]) => [this.#shownIndex(row), deleted, added],
    );
    this.#wantPages();
  }

  // Older Hosts lack the replacement table. Preserve pairing within their
  // cached pages without scanning every unloaded line of the document.
  #legacyReplacements() {
    const changes: Replacement[] = [];
    let start = 0,
      deleted = 0;
    for (const page of [...this.#pages.keys()].sort((a, b) => a - b)) {
      for (const { kind, row } of this.#pages.get(page)!.rows) {
        if (kind === "deleted") {
          if (!deleted || start + deleted !== row) {
            start = row;
            deleted = 0;
          }
          deleted++;
        } else {
          if (kind === "added") {
            const previous = changes.at(-1);
            if (deleted && start + deleted === row)
              changes.push([start, deleted, 1]);
            else if (
              previous &&
              previous[0] + previous[1] + previous[2] === row
            )
              previous[2]++;
          }
          deleted = 0;
        }
      }
    }
    return changes;
  }

  #previousOmission(index: number, field: "row" | "shown") {
    let low = 0;
    let high = this.#omissions.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.#omissions[mid]![field] <= index) low = mid + 1;
      else high = mid;
    }
    return this.#omissions[low - 1];
  }

  /** Maps a shown index to a row of the Host's diff or an omission. */
  #shown(index: number): Shown {
    const omission = this.#previousOmission(index, "shown");
    return omission?.shown === index
      ? { run: omission.run }
      : { row: index + (omission?.hidden ?? 0) };
  }

  #shownIndex(row: number): number {
    const omission = this.#previousOmission(row, "row");
    return omission ? Math.max(omission.shown, row - omission.hidden) : row;
  }

  expand(index: number) {
    const shown = this.#shown(index);
    if (!("run" in shown)) return;
    this.#expanded.add(shown.run);
    this.#layout();
    this.#changed();
    this.#kick();
  }

  #runOf(row: number): number | undefined {
    for (let run = 0; run < this.collapsed.length; run += 1) {
      const [start, length] = this.collapsed[run]!;
      if (row < start) return undefined;
      if (row < start + length)
        return this.#expanded.has(run) ? undefined : run;
    }
    return undefined;
  }

  #rowData(row: number): GitDiffRow | undefined {
    const page = this.#pages.get(Math.floor(row / PAGE_ROWS));
    return page && page.revision === this.revision
      ? page.rows[row % PAGE_ROWS]
      : undefined;
  }

  row(index: number): TextRow | undefined {
    const shown = this.#shown(index);
    if ("run" in shown)
      return {
        kind: "omission",
        text: "",
        complete: true,
        byteOffset: 0,
        omitted: this.collapsed[shown.run]![1],
      };
    const data = this.#rowData(shown.row);
    const page = this.#pages.get(Math.floor(shown.row / PAGE_ROWS));
    return (
      data && {
        kind: data.kind,
        text: data.text,
        complete: data.complete,
        byteOffset: data.byteOffset,
        syntax:
          page && page.revision === this.revision
            ? page.syntax.get(data.row)
            : undefined,
        ...(data.oldLine === undefined ? {} : { oldLine: data.oldLine }),
        ...(data.newLine === undefined ? {} : { newLine: data.newLine }),
      }
    );
  }

  /** The file line a shown row stands for (the new side when it exists). */
  lineOf(index: number): number | undefined {
    const shown = this.#shown(index);
    if ("run" in shown) return undefined;
    const data = this.#rowData(shown.row);
    return data?.newLine ?? data?.oldLine;
  }

  ensure(
    first: number,
    last: number,
    visibleFirst = first,
    visibleLast = last,
    indices?: (index: number) => number[],
  ) {
    this.#paused = false;
    this.#requested = true;
    this.#wanted = { first, last, visibleFirst, visibleLast };
    this.#indices = indices;
    this.#wantPages();
    if (!this.#wantedPages.includes(this.#reading)) this.#running?.abort();
    for (const [page, controller] of this.#syntaxRunning) {
      if (!this.#visiblePages.includes(page)) {
        controller.abort();
        this.#syntaxRunning.delete(page);
      }
    }
    this.#kick();
  }

  #wantPages() {
    const { first, last, visibleFirst, visibleLast } = this.#wanted;
    const pages = new Set<number>();
    const visible = new Set<number>();
    // Project the two sides independently, then deduplicate their raw pages.
    for (const index of pagesByPriority(
      1,
      { first, last },
      { first: visibleFirst, last: visibleLast },
    )) {
      for (const sourceIndex of this.#indices?.(index) ?? [index]) {
        if (sourceIndex >= this.count) continue;
        const shown = this.#shown(sourceIndex);
        if ("run" in shown) continue;
        const page = Math.floor(shown.row / PAGE_ROWS);
        pages.add(page);
        if (index >= visibleFirst && index <= visibleLast) visible.add(page);
      }
    }
    this.#visiblePages = [...visible];
    this.#wantedPages = [...pages];
  }

  #pagesFor(totalRows: number, collapsed: Array<[number, number]>) {
    // Raw pages rather than the entire span between distant split columns.
    if (this.#indices)
      return this.#visiblePages.filter((page) => page * PAGE_ROWS < totalRows);
    const pages = new Set<number>();
    for (
      let index = this.#wanted.visibleFirst;
      index <= this.#wanted.visibleLast;
      index++
    ) {
      let row = index;
      for (const [start, length] of collapsed) {
        if (row < start) break;
        if (row === start) {
          row = -1;
          break;
        }
        row += length - 1;
      }
      if (row >= 0 && row < totalRows) pages.add(Math.floor(row / PAGE_ROWS));
    }
    return [...pages];
  }

  retry() {
    this.error = undefined;
    this.#failed = undefined;
    if (!this.revision || this.#refreshFailed) this.open(false);
    else this.#kick();
    this.#changed();
  }

  /** Stops reading until rows are wanted again. */
  dispose() {
    if (this.#paused) return;
    this.#paused = true;
    this.#changed = () => {};
    this.#running?.abort();
    this.#opening?.abort();
    this.#locating?.abort();
    for (const controller of this.#syntaxRunning.values()) controller.abort();
    this.#syntaxRunning.clear();
  }

  #kick() {
    if (this.#running || this.#opening || this.#paused || !this.revision)
      return;
    const wanted = this.#wantedPages;
    let target: number | undefined;
    for (const page of wanted) {
      const stored = this.#pages.get(page);
      if (stored?.revision === this.revision) continue;
      if (page === this.#failed) return;
      target = page;
      break;
    }
    if (target === undefined) {
      if (!this.#requested) return;
      for (const page of this.#visiblePages) {
        const stored = this.#pages.get(page);
        if (stored) this.#readSyntax(page, stored);
      }
      return;
    }
    this.#reading = target;
    const page = target;
    const controller = new AbortController();
    this.#running = controller;
    void this.#readPage(page, controller.signal)
      .then((stored) => {
        if (controller.signal.aborted) return;
        if (stored.revision !== this.revision) {
          // The Host diffed again for another view; take its new shape.
          this.open(false);
          return;
        }
        this.#storePage(page, stored);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        this.#failed = page;
        if (!(error instanceof ReadConnectionLost)) this.error = error;
      })
      .finally(() => {
        if (this.#running === controller) this.#running = undefined;
        if (
          !controller.signal.aborted &&
          (this.error || this.#visiblePages.includes(page))
        )
          this.#changed();
        if (!this.error) this.#kick();
      });
  }

  #storePage(page: number, stored: Page) {
    this.#syntaxRunning.get(page)?.abort();
    this.#syntaxRunning.delete(page);
    this.#pages.set(page, stored);
    this.rowVersion++;
    const wanted = this.#wantedPages;

    for (const key of this.#pages.keys())
      if (
        !wanted.includes(key) &&
        this.#pages.size > wanted.length + CACHE_PAGES
      )
        this.#pages.delete(key);
    if (!this.#replacements) this.#layout();
  }

  #readSyntax(page: number, stored: Page) {
    if (
      stored.syntaxDone ||
      this.#syntaxRunning.has(page) ||
      this.#plainRevision === stored.revision ||
      stored.rows.length === 0
    )
      return;
    const controller = new AbortController();
    this.#syntaxRunning.set(page, controller);
    const start = page * PAGE_ROWS;
    const end = start + stored.rows.length;
    const read = async () => {
      let startRow = start;
      while (startRow < end) {
        const result = await this.#transport.request(
          "git.diffSyntax",
          {
            root: this.#root,
            source: this.#source,
            startRow,
            rowCount: end - startRow,
          },
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          this.#pages.get(page) !== stored ||
          result.revision !== stored.revision ||
          this.#plainRevision === stored.revision
        )
          return;
        if (!result.language) {
          this.#plainRevision = stored.revision;
          for (const other of this.#syntaxRunning.values()) other.abort();
          this.#syntaxRunning.clear();
          return;
        }
        for (const item of result.rows) stored.syntax.set(item.row, item.spans);
        this.rowVersion++;
        this.#changed();
        if (result.endRow <= startRow) break;
        startRow = result.endRow;
      }
      stored.syntaxDone = true;
    };
    void read()
      .catch((error) => {
        stored.syntaxDone =
          !controller.signal.aborted && !(error instanceof ReadConnectionLost);
      })
      .finally(() => {
        if (this.#syntaxRunning.get(page) === controller)
          this.#syntaxRunning.delete(page);
      });
  }

  async #readPage(
    page: number,
    signal: AbortSignal,
    expected = this.revision,
  ): Promise<Page> {
    const start = page * PAGE_ROWS;
    const read = (startRow: number) =>
      this.#transport.request(
        "git.diffRows",
        {
          root: this.#root,
          source: this.#source,
          startRow,
          rowCount: start + PAGE_ROWS - startRow,
          byteLimit: PAGE_BYTES,
        },
        signal,
      );
    const result = await read(start);
    const rows = [...result.rows];
    while (
      result.revision === expected &&
      rows.length > 0 &&
      rows.length < PAGE_ROWS &&
      start + rows.length < result.totalRows
    ) {
      const more = await read(rows.at(-1)!.row + 1);
      if (more.revision !== result.revision)
        return {
          revision: more.revision,
          rows: [],
          syntax: new Map(),
          syntaxDone: false,
        };
      if (!more.rows.length) break;
      rows.push(...more.rows);
    }
    return {
      revision: result.revision,
      rows,
      syntax: new Map(),
      syntaxDone: false,
    };
  }

  #checkRevision(
    expected: string | undefined,
    received: string,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    if (!this.#paused && this.revision === expected) {
      if (received === expected) return;
      if (!this.#opening) this.open(false);
    }
    throw new DOMException("Diff changed", "AbortError");
  }

  search: TextSource["search"] = async (query, from, direction, signal) => {
    const revision = this.revision;
    const shown = this.#shown(from.row);
    const row = "row" in shown ? shown.row : this.collapsed[shown.run]![0];
    const result = await this.#transport.request(
      "git.diffSearch",
      {
        root: this.#root,
        source: this.#source,
        query,
        from: { row, column: from.column },
        direction,
        caseSensitive: false,
      },
      signal,
    );
    this.#checkRevision(revision, result.revision, signal);
    if (!result.match) return { wrapped: result.wrapped };
    return { wrapped: result.wrapped, match: this.revealMatch(result.match) };
  };

  async matchAt(query: string, matchIndex: number, signal: AbortSignal) {
    const revision = this.revision;
    const result = await this.#transport.request(
      "git.diffSearch",
      {
        root: this.#root,
        source: this.#source,
        query,
        matchIndex,
        from: { row: 0, column: 0 },
        direction: "forward",
        caseSensitive: false,
      },
      signal,
    );
    this.#checkRevision(revision, result.revision, signal);
    return result.match && this.revealMatch(result.match);
  }

  revealMatch(match: GitDiffSearchMatch) {
    const run = this.#runOf(match.row);
    if (run !== undefined) {
      this.#expanded.add(run);
      this.#layout();
      this.#changed();
    }
    return { ...match, row: this.#shownIndex(match.row) };
  }

  read: TextSource["read"] = async (offset, length, signal) => {
    const revision = this.revision;
    const result = await this.#transport.request(
      "git.diffRead",
      { root: this.#root, source: this.#source, offset, length },
      signal,
    );
    this.#checkRevision(revision, result.revision, signal);
    return decodeBytes(result.bytesBase64);
  };

  rowEnd: TextSource["rowEnd"] = async (index, signal) => {
    const revision = this.revision;
    const shown = this.#shown(index);
    const row = "row" in shown ? shown.row : 0;
    const known = this.#rowData(row);
    if (known?.lineEnd !== undefined) return known.lineEnd;
    const result = await this.#transport.request(
      "git.diffRows",
      {
        root: this.#root,
        source: this.#source,
        startRow: row,
        rowCount: 1,
        byteLimit: 1,
      },
      signal,
    );
    this.#checkRevision(revision, result.revision, signal);
    const data = result.rows[0];
    return data?.lineEnd ?? data?.nextByteOffset ?? 0;
  };

  copy: TextSource["copy"] = async (first, last, signal) => {
    const revision = this.revision;
    const from = this.#shown(first);
    const to = this.#shown(last);
    const end = "row" in to ? to.row : this.collapsed[to.run]![0] - 1;
    let row =
      "row" in from
        ? from.row
        : this.collapsed[from.run]![0] + this.collapsed[from.run]![1];
    const lines: string[] = [];
    let continuation: { row: number; byteOffset: number } | undefined;
    while (row <= end) {
      // Rows inside an omission are not on screen and are not copied.
      const run = continuation ? undefined : this.#runOf(row);
      if (run !== undefined) {
        const [start, length] = this.collapsed[run]!;
        row = start + length;
        continue;
      }
      const result = await this.#transport.request(
        "git.diffRows",
        {
          root: this.#root,
          source: this.#source,
          startRow: row,
          rowCount: end - row + 1,
          byteLimit: PAGE_BYTES,
          ...(continuation ? { continuation } : {}),
        },
        signal,
      );
      this.#checkRevision(revision, result.revision, signal);
      if (!result.rows.length) break;
      for (const chunk of result.rows) {
        if (this.#runOf(chunk.row) !== undefined) continue;
        if (continuation && chunk.row === continuation.row)
          lines[lines.length - 1] += chunk.text;
        else lines.push(chunk.text);
      }
      const tail = result.rows.at(-1)!;
      continuation = tail.complete
        ? undefined
        : { row: tail.row, byteOffset: tail.nextByteOffset };
      row = tail.complete ? tail.row + 1 : tail.row;
    }
    return lines.join("\n");
  };
}
