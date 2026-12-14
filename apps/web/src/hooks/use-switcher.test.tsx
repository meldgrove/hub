import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { appIcons } from "@/app-icons";
import { stubFetch } from "@/test-utils";
import { useApplications } from "./use-switcher";

const me = vi.hoisted(() => ({ id: "one" }));
vi.mock("./use-me", () => ({ useMe: () => me }));
afterEach(() => {
  vi.unstubAllGlobals();
  me.id = "one";
});

it("keeps the menu during a refresh and removes links on a denial or account change", async () => {
  const crm = { id: "crm", name: "CRM", origin: "https://crm.example.org" };
  const granted = { body: { applications: [crm] } };
  const fetch = stubFetch(granted, granted);
  const client = new QueryClient();
  const { result, rerender } = renderHook(useApplications, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current).toMatchObject([crm]));
  expect(result.current[0]?.icon).toBe(appIcons.crm);
  const pending = Promise.withResolvers<Response>();
  fetch.mockImplementationOnce(() => pending.promise);
  const refresh = () => client.invalidateQueries({ queryKey: ["app-switch"] });
  const running = refresh();
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  rerender();
  expect(result.current).toMatchObject([crm]);
  pending.resolve(Response.json({ applications: [] }));
  await act(() => running);
  await waitFor(() => expect(result.current).toEqual([]));
  await act(refresh);
  await waitFor(() => expect(result.current).toMatchObject([crm]));
  me.id = "two";
  rerender();
  expect(result.current).toEqual([]);
});
