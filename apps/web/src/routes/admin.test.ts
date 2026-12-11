import { describe, expect, it } from "vitest";
import { createMemoryHistory } from "@tanstack/react-router";
import { MODULES } from "@/modules";
import { createAppRouter } from "@/router";

describe("the administration's routes", () => {
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ["/"] }) });
  /** The page's route; its id starts with the ids of the routes above it, e.g. "/admin/…". */
  const routeOf = (path: string) => router.getMatchedRoutes(path)[2];

  it("opens every page of its sidebar in its own area, not in the Hub's frame", () => {
    const pages = ["/admin", ...MODULES.flatMap((module) => module.admin ?? []).map((link) => link.to)];
    expect(pages).toContain("/admin/handbook");
    for (const page of pages) {
      expect(routeOf(page)?.fullPath, page).toBe(page);
      expect(routeOf(page)?.id, page).toMatch(/^\/admin\//);
    }
  });

  it("keeps the Hub's pages in the Hub's frame", () => {
    for (const link of MODULES.flatMap((module) => module.nav ?? [])) {
      expect(routeOf(link.to)?.id, link.to).toMatch(/^\/app\//);
    }
  });
});
