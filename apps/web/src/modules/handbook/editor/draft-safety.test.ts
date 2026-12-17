import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { rawRequest } from "./raw-api";
import { useDraftAutosave } from "./use-draft";

function editor() {
  return renderHook(
    (file) =>
      useDraftAutosave({
        pageId: "page",
        file,
        baseRevision: 1,
        savedFile: "Original",
        enabled: true,
      }),
    { initialProps: "Changed" },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("waits for the last draft write and prevents autosave through the end of a publish or discard", async () => {
  const write = Promise.withResolvers<Response>();
  const fetch = vi.fn(() => write.promise);
  vi.stubGlobal("fetch", fetch);
  const { result, rerender } = editor();
  void result.current.store();
  rerender("Newer text");
  const release = Promise.withResolvers<void>();
  const publish = vi.fn(() => release.promise);
  const finish = result.current.whilePaused(publish);
  window.dispatchEvent(new Event("pagehide"));
  expect(publish).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledOnce();
  await act(async () => write.resolve(new Response("{}")));
  expect(publish).toHaveBeenCalledOnce();
  expect(await result.current.store()).toBe(false);
  expect(fetch).toHaveBeenCalledOnce();
  release.resolve();
  expect(await finish).toBe(true);
});

it("waits for both a pagehide resend and the original write if the tab comes back", async () => {
  const write = Promise.withResolvers<Response>();
  const resend = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(write.promise).mockReturnValueOnce(resend.promise));
  const { result } = editor();
  void result.current.store();
  window.dispatchEvent(new Event("pagehide"));
  const discard = vi.fn(async () => {});
  const finish = result.current.whilePaused(discard);
  await act(async () => resend.resolve(new Response("{}")));
  expect(discard).not.toHaveBeenCalled();
  await act(async () => write.resolve(new Response("{}")));
  expect(await finish).toBe(true);
  expect(discard).toHaveBeenCalledOnce();
});

it("does not publish over a stalled write and resumes autosaving after the timeout", async () => {
  vi.useFakeTimers();
  const write = Promise.withResolvers<Response>();
  const fetch = vi.fn().mockReturnValueOnce(write.promise).mockResolvedValueOnce(new Response("{}"));
  vi.stubGlobal("fetch", fetch);
  const { result, rerender } = editor();
  void result.current.store();
  const publish = vi.fn(async () => {});
  const finish = result.current.whilePaused(publish);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await finish).toBe(false);
  expect(publish).not.toHaveBeenCalled();
  rerender("Newer text");
  await act(async () => {
    write.resolve(new Response("{}"));
    expect(await result.current.store()).toBe(true);
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("keeps a failed draft visibly unsaved and clears the error after a successful retry", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(new Response("", { status: 413 }))
      .mockResolvedValueOnce(new Response("{}")),
  );
  const { result, rerender } = editor();
  for (const error of ["failed", "size"]) {
    await act(async () => {
      expect(await result.current.store()).toBe(false);
    });
    expect(result.current.error).toBe(error);
    rerender(`Keep typing after ${error}`);
    expect(result.current.error).toBe(error);
    expect(result.current.savedAt).toBeNull();
  }
  await act(async () => {
    expect(await result.current.store()).toBe(true);
  });
  expect(result.current.error).toBeNull();
  expect(result.current.savedAt).toBeTruthy();
});

it.each(["/pages/page/draft", "/pages/page"])(
  "checks the exact encoded size of %s before sending",
  async (path) => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    const overhead = JSON.stringify({ markdown: "", baseRevision: 1 }).length;
    // UTF-8 ä and an escaped double quote each take two bytes in JSON.
    const markdown = 'ä"'.repeat(100_000) + "x".repeat(512 * 1024 - overhead - 400_000);
    const put = (text: string) => rawRequest("PUT", path, { body: { markdown: text, baseRevision: 1 } });
    expect((await put(markdown)).ok).toBe(true);
    expect((await put(markdown + "x")).status).toBe(413);
    expect(fetch).toHaveBeenCalledOnce();
  },
);
