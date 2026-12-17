import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { resetConfigForTests } from "../config";
import { closeDb, getPool } from "./client";
import { runMigrations } from "./migrate";
import { isDatabaseUnavailable } from "./outage";

beforeAll(async () => {
  await closeDb();
  vi.stubEnv("DATABASE_POOL_SIZE", "1");
  resetConfigForTests();
});

afterAll(async () => {
  await closeDb();
  vi.unstubAllEnvs();
  resetConfigForTests();
});

it("applies migrations on the one connection holding the lock and releases it", async () => {
  // A second checkout would wait for the migration itself.
  await runMigrations();
  const result = await getPool().query(
    "select count(*) from pg_locks where pid = pg_backend_pid() and locktype = 'advisory'",
  );
  expect(result.rows[0].count).toBe(0);
}, 5000);

it("bounds the wait for a busy pool and lets the worker retry", async () => {
  const pool = getPool();
  const held = await pool.connect();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const waiting = pool.connect().catch(isDatabaseUnavailable);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(pool.waitingCount).toBe(0);
    expect(await waiting).toBe(true);
  } finally {
    vi.useRealTimers();
    held.release();
  }
});
