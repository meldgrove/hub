import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BriefSettings } from "@hub/shared/api/brief";
import { stubFetch } from "@/test-utils";
import { useSaveBriefSettings } from "./api";

const settings: BriefSettings = {
  available: true,
  needsSetup: false,
  sourceStates: { calendar: "ok", gmail: "ok", notion: "ok", logbook: "ok", handbook: "ok" },
  preferences: { enabled: true, sources: null, emailPreviews: false, time: "07:30", days: [1, 2, 3, 4, 5] },
};

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useSaveBriefSettings(), { wrapper });
  const { sources: _all, ...update } = settings.preferences;
  return { client, save: () => result.current.mutateAsync(update) };
}

describe("useSaveBriefSettings", () => {
  it("reads the brief and Gmail's part of the agenda again, for every range of days", async () => {
    stubFetch({ body: settings });
    const { client, save } = setup();
    const again = [
      ["overview", "brief"],
      ["overview", "agenda", "gmail", 7],
      ["overview", "agenda", "gmail", 1],
    ];
    const kept = [["overview", "agenda", "calendar", 7], ["overview", "meetings"], ["connections"]];
    for (const key of [...again, ...kept]) client.setQueryData(key, {});

    await save();

    const invalidated = (key: unknown[]) => client.getQueryState(key)?.isInvalidated;
    expect(again.filter((key) => !invalidated(key))).toEqual([]);
    expect(kept.filter((key) => invalidated(key))).toEqual([]);
    expect(client.getQueryData(["overview", "brief-settings"])).toEqual(settings);
  });

  it("is done only when Gmail's part has been read again", async () => {
    stubFetch({ body: settings });
    const { client, save } = setup();
    let reads = 0;
    const gmail = new QueryObserver(client, {
      queryKey: ["overview", "agenda", "gmail", 7],
      queryFn: () => new Promise<number>((resolve) => setTimeout(() => resolve(++reads), 10)),
    });
    const stop = gmail.subscribe(() => undefined);
    await vi.waitFor(() => expect(gmail.getCurrentResult().data).toBe(1));

    await save();

    expect(gmail.getCurrentResult().data).toBe(2);
    stop();
  });
});
