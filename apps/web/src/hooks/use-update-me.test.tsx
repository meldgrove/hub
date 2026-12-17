import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@hub/shared/api/users";
import { stubFetch } from "@/test-utils";
import { useUpdateMe } from "./use-update-me";

const me: Me = {
  id: "7d9f3c56-63c4-4a3e-9d1b-4f7f6e2f9a10",
  email: "kim@example.org",
  name: "Kim Example",
  role: "member",
  image: null,
  locale: "en",
  timeZone: "America/New_York",
  teams: [],
  modules: [],
};

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const days = [
    ["overview", "meetings"],
    ["meetings", "overview"],
  ];
  for (const key of days) client.setQueryData(key, { state: "ok", items: [] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useUpdateMe(), { wrapper });
  const invalidated = () => days.map((key) => client.getQueryState(key)!.isInvalidated);
  return { result, invalidated };
}

describe("useUpdateMe", () => {
  it("fetches the overview and Meetings again after the time zone changes", async () => {
    stubFetch({ body: me });
    const { result, invalidated } = setup();
    await result.current.mutateAsync({ timeZone: "America/New_York" });
    expect(invalidated()).toEqual([true, true]);
  });

  it("keeps both after a language change", async () => {
    stubFetch({ body: { ...me, locale: "de" } });
    const { result, invalidated } = setup();
    await result.current.mutateAsync({ locale: "de" });
    expect(invalidated()).toEqual([false, false]);
  });
});
