/** Only replaceable View state is retained across a bridge restart. */
export function createViewSaves<T>(
  write: (key: string, value: T) => Promise<void>,
) {
  type Entry = { value: T; failed: boolean; saving?: Promise<void> };
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let queue = Promise.resolve();

  function stage(key: string, value: T) {
    const previous = entries.get(key);
    if (previous?.value !== value)
      entries.set(key, { value, failed: previous?.failed ?? false });
  }

  function flush(key: string) {
    const entry = entries.get(key);
    if (!entry) return Promise.resolve();
    if (entry.saving) return entry.saving;
    // Serialize writes and skip snapshots replaced while waiting. An older
    // reply must not change either the new snapshot or its error indication.
    queue = queue.then(async () => {
      if (entries.get(key) !== entry) return;
      try {
        await write(key, entry.value);
      } catch {
        if (entries.get(key) !== entry) return;
        entry.saving = undefined;
        entry.failed = true;
        for (const listener of listeners) listener();
        return;
      }
      if (entries.get(key) !== entry) return;
      entries.delete(key);
      if (entry.failed) for (const listener of listeners) listener();
    });
    entry.saving = queue;
    return queue;
  }

  return {
    stage,
    flush,
    save(key: string, value: T) {
      stage(key, value);
      return flush(key);
    },
    pending: (key: string) => entries.get(key)?.value,
    failed: (key: string) => entries.get(key)?.failed ?? false,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    retryFailed() {
      const retries = [];
      for (const [key, entry] of entries)
        if (entry.failed) retries.push(flush(key));
      return Promise.all(retries);
    },
  };
}
