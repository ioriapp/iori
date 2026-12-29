import { useEffect, useReducer, useState } from "react";
import { ReadConnectionLost, isAbort } from "./transport.ts";

export type Page<T> = { items: T[]; total?: number; hasMore?: boolean };
export type PageFetcher<T> = (
  start: number,
  count: number,
  signal: AbortSignal,
) => Promise<Page<T>>;

type Stored<T> = { items: T[]; generation: number };

type Range = { first: number; last: number };

/** Read the viewport first, then adjacent pages in the direction of travel. */
export function pagesByPriority(size: number, wanted: Range, visible: Range) {
  const pages: number[] = [];
  const first = Math.floor(visible.first / size);
  const last = Math.floor(visible.last / size);
  for (let page = first; page <= last; page++) pages.push(page);
  const before: number[] = [];
  const after: number[] = [];
  for (let page = first - 1; page >= Math.floor(wanted.first / size); page--)
    before.push(page);
  for (let page = last + 1; page <= Math.floor(wanted.last / size); page++)
    after.push(page);
  return wanted.last - visible.last >= visible.first - wanted.first
    ? pages.concat(after, before)
    : pages.concat(before, after);
}

/**
 * A list read by position, a page at a time. Pages outside the wanted range
 * are dropped past a fixed number; a refresh keeps showing the old pages
 * until each is replaced, and at most one request is in flight.
 */
export class PagedList<T> {
  readonly pageSize: number;
  #fetch: PageFetcher<T>;
  #maxPages: number;
  #pages = new Map<number, Stored<T>>();
  #generation = 0;
  #receivedGeneration = -1;
  #wanted = { first: 0, last: 0 };
  #running?: AbortController;
  #reading = 0;
  #visible = { first: 0, last: 0 };
  #listeners = new Set<() => void>();
  #paused = false;
  #waitingForConnection = false;
  #failedPage?: number;
  total: number | undefined;
  hasMore = true;
  error: unknown;

  constructor(fetch: PageFetcher<T>, pageSize = 128, maxPages = 16) {
    this.#fetch = fetch;
    this.pageSize = pageSize;
    this.#maxPages = maxPages;
  }

  /** Rows to show: the known total, or what is loaded plus one row while more may follow. */
  get count(): number {
    if (this.total !== undefined) return this.total;
    let loaded = 0;
    for (const [start, page] of this.#pages)
      loaded = Math.max(loaded, start + page.items.length);
    return loaded + (this.hasMore ? 1 : 0);
  }

  get loaded(): boolean {
    return this.#pages.size > 0 || !this.hasMore;
  }

  get(index: number, currentOnly = false): T | undefined {
    const start = index - (index % this.pageSize);
    const page = this.#pages.get(start);
    if (currentOnly && page?.generation !== this.#generation) return undefined;
    return page?.items[index - start];
  }

  /** Whether this generation has received its own count/page, not retained data. */
  get currentLoaded(): boolean {
    return this.#receivedGeneration === this.#generation;
  }

  /** Search only cached pages, optionally excluding retained older generations. */
  indexOf(
    predicate: (item: T) => boolean,
    currentOnly = false,
  ): number | undefined {
    for (const [start, page] of this.#pages) {
      if (currentOnly && page.generation !== this.#generation) continue;
      const index = page.items.findIndex(predicate);
      if (
        index >= 0 &&
        (this.total === undefined || start + index < this.total)
      )
        return start + index;
    }
    return undefined;
  }

  /** Loads the pages that cover rows `first`..`last`. */
  ensure(
    first: number,
    last: number,
    visibleFirst = first,
    visibleLast = last,
  ): void {
    this.#visible = { first: visibleFirst, last: visibleLast };
    this.#wanted = { first: Math.max(0, first), last: Math.max(first, last) };
    if (this.#reading > last || this.#reading + this.pageSize <= first)
      this.#running?.abort();
    this.#paused = false;
    this.#kick();
  }

  /** Something changed: read the wanted pages again while showing the current ones. */
  refresh(): void {
    this.#generation += 1;
    this.#waitingForConnection = false;
    this.#failedPage = undefined;
    this.error = undefined;
    this.#kick();
  }

  retry(): void {
    this.#failedPage = undefined;
    this.error = undefined;
    this.#notify();
    this.#kick();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Stops reading until rows are wanted again (a hidden or unmounted view). */
  pause(): void {
    this.#paused = true;
    this.#running?.abort();
  }

  #notify() {
    for (const listener of this.#listeners) listener();
  }

  #nextPage(): number | undefined {
    const first = this.#visible.first - (this.#visible.first % this.pageSize);
    if (
      this.total !== undefined &&
      first >= this.total &&
      first > 0 &&
      !this.currentLoaded
    )
      return this.#failedPage === 0 ? undefined : 0;
    for (const pageIndex of pagesByPriority(
      this.pageSize,
      this.#wanted,
      this.#visible,
    )) {
      const start = pageIndex * this.pageSize;
      if (this.total !== undefined && start >= this.total && start > 0)
        continue;
      const page = this.#pages.get(start);
      if (page && page.generation === this.#generation) continue;
      if (!page && this.total === undefined && !this.hasMore && start > 0)
        break;
      if (start === this.#failedPage) return undefined;
      return start;
    }
    return undefined;
  }

  #kick() {
    if (this.#running || this.#paused || this.#waitingForConnection) return;
    const start = this.#nextPage();
    if (start === undefined) return;
    const controller = new AbortController();
    this.#running = controller;
    this.#reading = start;
    const generation = this.#generation;
    void this.#fetch(start, this.pageSize, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        if (generation === this.#generation)
          this.#receivedGeneration = generation;
        this.#pages.set(start, { items: page.items, generation });
        if (page.total !== undefined) this.total = page.total;
        else {
          this.total = undefined;
          if (page.hasMore === false) {
            this.hasMore = false;
            for (const key of [...this.#pages.keys()])
              if (key > start) this.#pages.delete(key);
          } else if (page.items.length === this.pageSize) this.hasMore = true;
        }
        if (this.total !== undefined)
          for (const key of [...this.#pages.keys()])
            if (key >= this.total && key > 0) this.#pages.delete(key);
        this.#evict();
        this.error = undefined;
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          generation !== this.#generation ||
          isAbort(error)
        )
          return;
        // A lost connection is not a failure here; the watch reads again after reconnecting.
        if (error instanceof ReadConnectionLost) {
          this.#waitingForConnection = true;
        } else {
          this.error = error;
          this.#failedPage = start;
        }
      })
      .finally(() => {
        if (this.#running === controller) this.#running = undefined;
        if (!controller.signal.aborted) this.#notify();
        if (!this.error) this.#kick();
      });
  }

  #evict() {
    if (this.#pages.size <= this.#maxPages) return;
    const center = (this.#wanted.first + this.#wanted.last) / 2;
    const far = [...this.#pages.keys()].sort(
      (a, b) => Math.abs(b - center) - Math.abs(a - center),
    );
    for (const key of far) {
      if (this.#pages.size <= this.#maxPages) break;
      if (key > this.#wanted.last || key + this.pageSize <= this.#wanted.first)
        this.#pages.delete(key);
    }
  }
}

/** A paged list owned by a component; a new list is made when `key` changes. */
export function usePagedList<T>(
  key: string,
  fetch: PageFetcher<T>,
  pageSize?: number,
  maxPages?: number,
): PagedList<T> {
  const [state, setState] = useState(() => ({
    key,
    list: new PagedList(fetch, pageSize, maxPages),
  }));
  let list = state.list;
  if (state.key !== key) {
    list = new PagedList(fetch, pageSize, maxPages);
    setState({ key, list });
  }
  const [, render] = useReducer((value: number) => value + 1, 0);
  useEffect(() => {
    const stop = list.subscribe(render);
    return () => {
      stop();
      list.pause();
    };
  }, [list]);
  return list;
}
