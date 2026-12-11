import { describe, expect, it } from "vitest";
import type { GitSource } from "@hub/shared/api/handbook/git";
import { gitFormOf, gitSettingsOf, ruleRow, rulesOf, rulesText, ruleValues, syncStateOf } from "./rules";

const source = (overrides: Partial<GitSource> = {}): GitSource => ({
  repository: "example-org/it-docs",
  url: "https://github.com/example-org/it-docs",
  directory: "docs",
  include: [{ key: "visibility", values: ["public", "staff"] }],
  exclude: [],
  commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
  syncRequestedAt: null,
  checkedAt: "2026-12-11T09:00:00.000Z",
  syncedAt: "2026-12-11T08:00:00.000Z",
  error: null,
  skipped: [],
  ...overrides,
});

describe("rules of a space from GitHub", () => {
  it("reads values separated by commas", () => {
    expect(ruleValues(" public,staff , ,/staff ")).toEqual(["public", "staff", "/staff"]);
    expect(ruleValues("")).toEqual([]);
  });

  it("turns rows into rules and leaves out empty rows", () => {
    expect(
      rulesOf([ruleRow(" visibility ", "public, staff"), ruleRow("", " "), ruleRow("agent.can_answer", "")]),
    ).toEqual([
      { key: "visibility", values: ["public", "staff"] },
      // Half-filled rows go to the API, which names what is missing.
      { key: "agent.can_answer", values: [] },
    ]);
  });

  it("goes from settings to the form and back", () => {
    const form = gitFormOf(source({ exclude: [{ key: "agent.can_answer", values: ["false"] }] }));
    expect(form.include.map((row) => row.values)).toEqual(["public, staff"]);
    expect(gitSettingsOf({ ...form, repository: " example-org/it-docs ", directory: " docs " })).toEqual({
      repository: "example-org/it-docs",
      directory: "docs",
      include: [{ key: "visibility", values: ["public", "staff"] }],
      exclude: [{ key: "agent.can_answer", values: ["false"] }],
    });
  });

  it("says the rules in words", () => {
    expect(
      rulesText([
        { key: "visibility", values: ["public", "staff"] },
        { key: "agent.can_answer", values: ["true"] },
      ]),
    ).toBe("visibility = public, staff; agent.can_answer = true");
  });
});

describe("the state of a sync", () => {
  it("is synced with a short commit, maybe with a sync due", () => {
    expect(syncStateOf(source())).toEqual({
      kind: "synced",
      checkedAt: "2026-12-11T09:00:00.000Z",
      commit: "1a2b3c4",
      pending: false,
    });
    expect(syncStateOf(source({ syncRequestedAt: "2026-12-11T09:30:00.000Z" }))).toMatchObject({
      kind: "synced",
      pending: true,
    });
  });

  it("waits for the first sync", () => {
    expect(
      syncStateOf(source({ commit: null, checkedAt: null, syncRequestedAt: "2026-12-11T09:30:00.000Z" })),
    ).toEqual({ kind: "first", pending: true });
  });

  it("shows why the last sync failed, also after an earlier one worked", () => {
    expect(
      syncStateOf(
        source({
          error: "The GitHub App has no access to example-org/it-docs",
          errorCode: "github_no_access",
          errorDetails: { repository: "example-org/it-docs" },
        }),
      ),
    ).toEqual({
      kind: "failed",
      code: "github_no_access",
      details: { repository: "example-org/it-docs" },
      checkedAt: "2026-12-11T09:00:00.000Z",
      pending: false,
    });
  });

  it("reads codes it has no words for, and failures stored before the codes, as a failed sync", () => {
    for (const failure of [
      {
        error: "The sync failed; the Hub tries again",
        errorCode: "constructor",
        errorDetails: { status: 409 },
      },
      { error: "The GitHub App has no access to example-org/it-docs" },
    ]) {
      expect(syncStateOf(source(failure))).toMatchObject({
        kind: "failed",
        code: "sync_failed",
        details: { repository: "example-org/it-docs" },
      });
    }
  });
});
