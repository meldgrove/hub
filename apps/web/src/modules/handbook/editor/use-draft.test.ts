import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDraftAutosave } from "./use-draft";

const PAGE = "0b5a3e5e-3c1f-4d8e-9f3a-111111111111";

/** Holds every draft write until the test answers it; records what was sent. */
function holdWrites() {
  const writes: { markdown: string; keepalive: boolean; answer: () => void }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((resolve) => {
          const { markdown } = JSON.parse(String(init.body)) as { markdown: string };
          writes.push({
            markdown,
            keepalive: init.keepalive === true,
            answer: () => resolve(new Response("{}", { status: 200 })),
          });
        }),
    ),
  );
  return writes;
}

function editor(file: string) {
  return renderHook((props) => useDraftAutosave(props), {
    initialProps: { pageId: PAGE, file, baseRevision: 3, savedFile: "Connect.", enabled: true },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("useDraftAutosave", () => {
  it("stores a newer text only after the write before it, so the older never lands last", async () => {
    const writes = holdWrites();
    const { result, rerender } = editor("Connect first.");
    void act(() => void result.current.store());
    await waitFor(() => expect(writes).toHaveLength(1));

    rerender({
      pageId: PAGE,
      file: "Connect first. Then sign in.",
      baseRevision: 3,
      savedFile: "Connect.",
      enabled: true,
    });
    let stored: Promise<boolean> = Promise.resolve(false);
    act(() => {
      stored = result.current.store();
    });
    await Promise.resolve();
    expect(writes).toHaveLength(1);

    await act(async () => writes[0]!.answer());
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]!.markdown).toBe("Connect first. Then sign in.");
    await act(async () => writes[1]!.answer());
    await expect(stored).resolves.toBe(true);
  });

  it("sends the text again with keepalive when the page closes while it is on its way", async () => {
    const writes = holdWrites();
    const { result } = editor("Connect first.");
    void act(() => void result.current.store());
    await waitFor(() => expect(writes).toHaveLength(1));

    act(() => void window.dispatchEvent(new Event("pagehide")));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toMatchObject({ markdown: "Connect first.", keepalive: true });
  });
});
