import { useCallback } from "react";
import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { z } from "zod";
import { appRoute, requireRole } from "@/routes/app";
import { SearchPage } from "./search-page";

const searchRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/search",
  beforeLoad: requireRole("member"),
  validateSearch: z.object({ q: z.string().max(500).optional().catch(undefined) }),
  component: function SearchRoute() {
    const { q } = searchRoute.useSearch();
    const navigate = searchRoute.useNavigate();
    const onSearch = useCallback(
      (value: string | undefined) => void navigate({ search: { q: value }, replace: true }),
      [navigate],
    );
    return <SearchPage q={q ?? ""} onSearch={onSearch} />;
  },
});

export const routes: AnyRoute[] = [searchRoute];
