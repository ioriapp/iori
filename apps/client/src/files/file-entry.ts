import type { FileEntry } from "@iori/protocol";
import { parentOf } from "./tree-anchor.ts";

export const isDirectory = (entry: FileEntry) =>
  entry.kind === "directory" ||
  (entry.kind === "symlink" &&
    entry.targetKind === "directory" &&
    entry.symlinkTarget === "inside_root");

/** Shared by drag and drop and the folder picker. The Host resolves real paths. */
export const canMoveToFolder = (from: string, folder: string) =>
  folder !== parentOf(from) &&
  folder !== from &&
  !folder.startsWith(`${from}/`);

export const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function duplicateNames(names: string[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  return duplicates;
}
