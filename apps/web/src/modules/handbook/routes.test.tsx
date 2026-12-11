import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryHistory } from "@tanstack/react-router";
import { createAppRouter } from "@/router";

describe("the Handbook's routes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("links to a space by one route only: the space's address shows the space", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ["/"] }) });

    const space = router.buildLocation({ to: "/handbook/$space", params: { space: "it" } });
    expect(space.pathname).toBe("/handbook/it");
    const page = router.buildLocation({
      to: "/handbook/$space/$",
      params: { space: "it", _splat: "network/vpn" },
    });
    expect(page.pathname).toBe("/handbook/it/network/vpn");
    expect(warn).not.toHaveBeenCalled();

    const routeOf = (path: string) => router.getMatchedRoutes(path)[2]?.id;
    expect(routeOf("/handbook/it")).toMatch(/\/handbook\/\$space\/$/);
    expect(routeOf("/handbook/it/")).toMatch(/\/handbook\/\$space\/$/);
    expect(routeOf("/handbook/it/network/vpn")).toMatch(/\/handbook\/\$space\/\$$/);
    expect(routeOf("/handbook/it/-/settings")).toMatch(/\/handbook\/\$space\/-\/settings$/);
  });
});
