import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "../logger";
import { pendingActivityWrites, recordActivity, withActivity } from "./activity";
import type { ServicePrincipal } from "./principal";

const crew: ServicePrincipal = {
  kind: "service",
  credentialId: "c0ffee00-0000-4000-8000-000000000000",
  name: "Crew",
  teams: [],
};
const entry = { action: "search", query: "salary bands", results: 1, ms: 5 } as const;

const database = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("../db/client", () => ({ getDb: () => database.current }));

/** Makes the database's insert do what `write` does with the values. */
function fakeDb(write: (values: unknown) => Promise<unknown>) {
  const values = vi.fn(write);
  const tx = { execute: async () => undefined, insert: () => ({ values }) };
  database.current = { transaction: (run: (handle: typeof tx) => Promise<unknown>) => run(tx) };
  return { values };
}

/** A write that hangs until `release` is called. */
function hangingWrites() {
  const waiting: Array<() => void> = [];
  return {
    write: () => new Promise<void>((resolve) => waiting.push(resolve)),
    release: async () => {
      for (const resolve of waiting) resolve();
      await vi.waitFor(() => expect(pendingActivityWrites()).toBe(0));
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe("recordActivity", () => {
  it("answers without waiting for a write that hangs", async () => {
    const warn = vi.spyOn(logger, "warn");
    const hanging = hangingWrites();
    const { values } = fakeDb(hanging.write);
    const started = performance.now();
    await recordActivity(crew, entry, 20);
    expect(performance.now() - started).toBeLessThan(500);
    expect(values).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(
      { waitMs: 20 },
      "AI activity is slow to record; answered without waiting",
    );
    await hanging.release();
  });

  it("holds at most half the connections: further entries are dropped, then recording resumes", async () => {
    const warn = vi.spyOn(logger, "warn");
    const hanging = hangingWrites();
    const { values } = fakeDb(hanging.write);
    // DATABASE_POOL_SIZE is 10.
    for (let index = 0; index < 7; index += 1) await recordActivity(crew, entry, 5);
    expect(values).toHaveBeenCalledTimes(5);
    expect(pendingActivityWrites()).toBe(5);
    expect(warn).toHaveBeenCalledWith(
      { pending: 5 },
      "AI activity not recorded: earlier entries are still being written",
    );
    await hanging.release();
    await recordActivity(crew, entry, 5);
    expect(values).toHaveBeenCalledTimes(6);
    await hanging.release();
  });

  it("never fails the request, and logs a failed write without the query", async () => {
    const warn = vi.spyOn(logger, "warn");
    const error = Object.assign(new Error('value "salary bands" too long'), { code: "22001" });
    fakeDb(() => Promise.reject(error));
    await expect(recordActivity(crew, entry)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith({ code: "22001" }, "could not record AI activity");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("salary bands");
    expect(pendingActivityWrites()).toBe(0);
  });

  it("finds the database's code inside Drizzle's wrapper", async () => {
    const warn = vi.spyOn(logger, "warn");
    const cause = Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" });
    const wrapped = Object.assign(new Error('Failed query: insert … params: "salary bands"'), {
      query: 'insert into "agent_activity" …',
      params: ["salary bands"],
      cause,
    });
    fakeDb(() => Promise.reject(wrapped));
    await recordActivity(crew, entry);
    expect(warn).toHaveBeenCalledWith({ code: "55P03" }, "could not record AI activity");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("salary bands");
  });
});

describe("withActivity", () => {
  it("records the number of results, or failed when the request throws", async () => {
    const { values } = fakeDb(async () => undefined);
    const found = withActivity(
      crew,
      { action: "search", query: "travel" },
      async () => ["a", "b"],
      (value) => value.length,
    );
    await expect(found).resolves.toEqual(["a", "b"]);
    const broken = withActivity(
      crew,
      { action: "search", query: "travel" },
      () => Promise.reject(new Error("The embedding service is down")),
      () => 0,
    );
    await expect(broken).rejects.toThrow("The embedding service is down");
    expect(values.mock.calls.map(([row]) => (row as { results: number | null }).results)).toEqual([2, null]);
  });
});
