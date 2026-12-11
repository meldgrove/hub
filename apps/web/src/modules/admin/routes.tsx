import { createRoute, type AnyRoute } from "@tanstack/react-router";
import { z } from "zod";
import { appRoute, requireRole } from "@/routes/app";
import { AccessPage } from "./access-page";
import { AiPage } from "./ai-page";
import { AuditPage } from "./audit-page";
import { ModulesPage } from "./modules-page";

const accessRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/access",
  beforeLoad: requireRole("admin"),
  validateSearch: z.object({
    access: z.enum(["without", "all"]).optional().catch(undefined),
  }),
  component: function AccessRoute() {
    const { access } = accessRoute.useSearch();
    const navigate = accessRoute.useNavigate();
    return (
      <AccessPage
        access={access ?? "with"}
        onAccess={(next) =>
          void navigate({ search: { access: next === "with" ? undefined : next }, replace: true })
        }
      />
    );
  },
});

const auditRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/audit",
  beforeLoad: requireRole("admin"),
  validateSearch: z.object({
    page: z.coerce.number().int().min(1).max(100_000).optional().catch(undefined),
  }),
  component: function AuditRoute() {
    const { page } = auditRoute.useSearch();
    const navigate = auditRoute.useNavigate();
    return (
      <AuditPage
        page={page ?? 1}
        onPage={(next) => void navigate({ search: { page: next > 1 ? next : undefined } })}
      />
    );
  },
});

const aiRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/ai",
  beforeLoad: requireRole("admin"),
  component: AiPage,
});

const modulesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/modules",
  beforeLoad: requireRole("admin"),
  component: ModulesPage,
});

export const routes: AnyRoute[] = [accessRoute, aiRoute, modulesRoute, auditRoute];
