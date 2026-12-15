import { describe, expect, it } from "vitest";
import { applyConflict, combineWithItem, readItemConflict, readPageConflict, saveBlocker } from "./conflict";

const body = {
  error: { code: "page_changed", message: "Someone else changed this page." },
  current: {
    revision: 7,
    markdown: "---\ntitle: A\n---\n\nTheirs\n",
    updatedBy: { id: null, name: "Kim", email: null },
  },
  merged: "---\ntitle: A\n---\n\n<<<<<<< yours\nMine\n=======\nTheirs\n>>>>>>> current\n",
  conflicts: 1,
};

describe("save conflicts", () => {
  it("reads a page_changed answer", () => {
    expect(readPageConflict(body)).toEqual({
      currentRevision: 7,
      merged: body.merged,
      conflicts: 1,
      updatedBy: "Kim",
    });
    expect(readPageConflict({ error: { code: "page_locked" } })).toBeNull();
    expect(readPageConflict(null)).toBeNull();
  });

  it("continues from the current revision with the merged text, and blocks saving until resolved", () => {
    const conflict = readPageConflict(body)!;
    const next = applyConflict({ file: "mine", baseRevision: 5, conflict: null }, conflict);
    expect(next.baseRevision).toBe(7);
    expect(next.file).toBe(body.merged);
    expect(saveBlocker(next.file)).toBe("conflict_markers");
    expect(saveBlocker("---\ntitle: A\n---\n\nMine and theirs\n")).toBeNull();
  });
});

describe("conflicts in a change set", () => {
  const current = {
    version: "v2",
    action: "update" as const,
    baseRevision: 5,
    markdown: "One.\n\nTwo, theirs.\n",
    updatedBy: { id: null, name: "Kim", email: null },
  };
  const base = { savedFile: "One.\n\nTwo.\n", baseRevision: 3, itemVersion: "v1" };

  it("reads an item_changed answer", () => {
    expect(readItemConflict({ error: { code: "item_changed", message: "Changed" }, current })).toEqual(
      current,
    );
    expect(readItemConflict({ error: { code: "path_taken", message: "Taken" } })).toBeNull();
    expect(readItemConflict(undefined)).toBeNull();
  });

  it("combines both changes and starts the next save from the current one", () => {
    const next = { savedFile: current.markdown, baseRevision: 5, itemVersion: "v2" };
    expect(combineWithItem("One, mine.\n\nTwo.\n", base, current)).toEqual({
      file: "One, mine.\n\nTwo, theirs.\n",
      clean: true,
      base: next,
    });
    const overlap = combineWithItem("One.\n\nTwo, mine.\n", base, current);
    expect(overlap).toMatchObject({ clean: false, base: next });
    expect(saveBlocker(overlap.file)).toBe("conflict_markers");
  });

  it("keeps the text when the page was deleted, as a change that is still to save", () => {
    const deleted = { ...current, action: "delete" as const, markdown: null };
    const mine = "One, mine.\n\nTwo.\n";
    expect(combineWithItem(mine, base, deleted)).toEqual({
      file: mine,
      clean: false,
      base: { savedFile: base.savedFile, baseRevision: 5, itemVersion: "v2" },
    });
  });
});
