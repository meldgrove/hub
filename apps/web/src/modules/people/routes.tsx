import { useCallback } from "react";
import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { z } from "zod";
import { appRoute, requireRole } from "@/routes/app";
import { PeoplePage } from "./people-page";

const peopleRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/people",
  beforeLoad: requireRole("member"),
  validateSearch: z.object({
    q: z.string().max(100).optional().catch(undefined),
    team: z.uuid().optional().catch(undefined),
  }),
  component: function PeopleRoute() {
    const { q, team } = peopleRoute.useSearch();
    const navigate = peopleRoute.useNavigate();
    const onSearch = useCallback(
      (search: { q?: string; team?: string }) => void navigate({ search, replace: true }),
      [navigate],
    );
    return <PeoplePage q={q ?? ""} team={team} onSearch={onSearch} />;
  },
});

export const routes: AnyRoute[] = [peopleRoute];
