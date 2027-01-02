import { useCallback } from "react";
import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { z } from "zod";
import { searchFiltersSchema } from "@hub/shared/api/search";
import { appRoute, requireRole } from "@/routes/app";
import { code, lazyComponent } from "@/lib/lazy";
import type { SearchParams } from "./search-page";

const SearchPage = lazyComponent(() => import("./search-page"), "SearchPage");

const shape = searchFiltersSchema.shape;
const searchRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/search",
  beforeLoad: requireRole("member"),
  validateSearch: z.object({
    q: z.string().max(500).optional().catch(undefined),
    source: shape.source.catch(undefined),
    type: shape.type.catch(undefined),
    team: shape.team.catch(undefined),
    from: shape.from.catch(undefined),
    to: shape.to.catch(undefined),
  }),
  loader: code(SearchPage),
  component: function SearchRoute() {
    const query = searchRoute.useSearch();
    const navigate = searchRoute.useNavigate();
    const onSearch = useCallback(
      (search: SearchParams) => void navigate({ search, replace: true }),
      [navigate],
    );
    return <SearchPage query={query} onSearch={onSearch} />;
  },
});

export const routes: AnyRoute[] = [searchRoute];
