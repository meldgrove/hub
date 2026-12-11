import { afterEach, describe, expect, it, vi } from "vitest";
import type { DbOrTx } from "../db/client";
import { logger } from "../logger";
import { recordActivity, withActivity } from "./activity";
import type { ServicePrincipal } from "./principal";

const crew: ServicePrincipal = {
  kind: "service",
  credentialId: "c0ffee00-0000-4000-8000-000000000000",
  name: "Crew",
};

/** A database whose insert does what `write` does with the values. */
function fakeDb(write: (values: unknown) => Promise<unknown>) {
  const values = vi.fn(write);
  return { db: { insert: () => ({ values }) } as unknown as DbOrTx, values };
}

afterEach(() => vi.restoreAllMocks());

describe("recordActivity", () => {
  it("answers without waiting for a write that hangs", async () => {
    const warn = vi.spyOn(logger, "warn");
    const { db, values } = fakeDb(() => new Promise(() => {}));
    const started = performance.now();
    await recordActivity(db, crew, { action: "search", query: "salary bands", results: 1, ms: 5 }, 20);
    expect(performance.now() - started).toBeLessThan(500);
    expect(values).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      { waitMs: 20 },
      "AI activity is slow to record; answered without waiting",
    );
  });

  it("never fails the request, and logs a failed write without the query", async () => {
    const warn = vi.spyOn(logger, "warn");
    const error = Object.assign(new Error('value "salary bands" too long'), { code: "22001" });
    const { db } = fakeDb(() => Promise.reject(error));
    await expect(
      recordActivity(db, crew, { action: "search", query: "salary bands", results: 1, ms: 5 }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith({ code: "22001" }, "could not record AI activity");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("salary bands");
  });
});

describe("withActivity", () => {
  it("records the number of results, or failed when the request throws", async () => {
    const { db, values } = fakeDb(async () => undefined);
    const found = withActivity(
      db,
      crew,
      { action: "search", query: "travel" },
      async () => ["a", "b"],
      (v) => v.length,
    );
    await expect(found).resolves.toEqual(["a", "b"]);
    const broken = withActivity(
      db,
      crew,
      { action: "search", query: "travel" },
      () => Promise.reject(new Error("Qdrant is down")),
      () => 0,
    );
    await expect(broken).rejects.toThrow("Qdrant is down");
    expect(values.mock.calls.map(([row]) => (row as { results: number | null }).results)).toEqual([2, null]);
  });
});
