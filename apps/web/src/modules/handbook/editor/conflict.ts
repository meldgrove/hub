import { itemConflictSchema, type ItemConflict } from "@hub/shared/api/handbook/changes";
import { hasConflictMarkers, mergeText } from "@hub/shared/handbook/merge";

/** The body of a 409 `page_changed` answer (contract: pageConflictSchema). */
export type PageConflict = {
  currentRevision: number;
  merged: string;
  conflicts: number;
  updatedBy: string | null;
};

/** Reads a 409 `page_changed` body; null when it is something else. */
export function readPageConflict(body: unknown): PageConflict | null {
  if (typeof body !== "object" || body === null) return null;
  const value = body as {
    error?: { code?: unknown };
    current?: { revision?: unknown; updatedBy?: { name?: unknown } | null };
    merged?: unknown;
    conflicts?: unknown;
  };
  if (value.error?.code !== "page_changed") return null;
  if (typeof value.current?.revision !== "number" || typeof value.merged !== "string") return null;
  return {
    currentRevision: value.current.revision,
    merged: value.merged,
    conflicts: typeof value.conflicts === "number" ? value.conflicts : 0,
    updatedBy: typeof value.current.updatedBy?.name === "string" ? value.current.updatedBy.name : null,
  };
}

export type SaveBase = { file: string; baseRevision: number; conflict: PageConflict | null };

/**
 * After a conflict, the editor holds the merged text with conflict blocks,
 * and the next save starts from the current revision.
 */
export function applyConflict(state: SaveBase, conflict: PageConflict): SaveBase {
  return { file: conflict.merged, baseRevision: conflict.currentRevision, conflict };
}

/** Reads a 409 `item_changed` body (contract: itemConflictSchema): the page as the change set has it now. */
export function readItemConflict(body: unknown): ItemConflict["current"] | null {
  return itemConflictSchema.safeParse(body).data?.current ?? null;
}

/** What a save into a change set starts from: the file and revision, and the page's item there (null: none). */
export type SuggestionBase = { savedFile: string; baseRevision: number; itemVersion: string | null };

/**
 * After someone else changed the page in the change set: both changes
 * combined, with conflict blocks where they overlap (`clean: false`), and
 * what the next save starts from. Where they deleted the page, the text
 * stays, and the next save brings the page back with it.
 */
export function combineWithItem(file: string, base: SuggestionBase, current: ItemConflict["current"]) {
  const next = { baseRevision: current.baseRevision ?? 0, itemVersion: current.version };
  if (current.markdown === null) {
    return { file, clean: false, base: { ...next, savedFile: base.savedFile } };
  }
  const merged = mergeText(base.savedFile, file, current.markdown);
  return { file: merged.text, clean: merged.clean, base: { ...next, savedFile: current.markdown } };
}

/** Why the editor may not save now, or null. */
export function saveBlocker(file: string): "conflict_markers" | null {
  return hasConflictMarkers(file) ? "conflict_markers" : null;
}
