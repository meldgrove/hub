import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { syncWithRetry } from ".";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const unreachable = () => new Error("Keycloak is down");

it("runs a failed directory sync once more after a minute", async () => {
  const sync = vi.fn().mockRejectedValueOnce(unreachable()).mockResolvedValueOnce({ people: 1 });
  const result = syncWithRetry(sync, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(59_000);
  expect(sync).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await result).toEqual({ people: 1 });
  expect(sync).toHaveBeenCalledTimes(2);
});

it("leaves a second failure to the next scheduled sync", async () => {
  const sync = vi.fn().mockRejectedValue(unreachable());
  const result = expect(syncWithRetry(sync, new AbortController().signal)).rejects.toThrow(
    "Keycloak is down",
  );
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  await result;
  expect(sync).toHaveBeenCalledTimes(2);
});

it("does not hold up a worker that stops", async () => {
  const stopping = new AbortController();
  const sync = vi.fn().mockRejectedValue(unreachable());
  const result = expect(syncWithRetry(sync, stopping.signal)).rejects.toThrow("Keycloak is down");
  await vi.advanceTimersByTimeAsync(1_000);
  stopping.abort();
  await result;
  expect(sync).toHaveBeenCalledTimes(1);
});
