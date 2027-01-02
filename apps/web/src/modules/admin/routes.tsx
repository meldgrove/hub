import { createRoute, redirect, type AnyRoute } from "@tanstack/react-router";
import { z } from "zod";
import { requireRole } from "@/routes/app";
import { adminRoute } from "@/routes/admin";
import { code, lazyComponent } from "@/lib/lazy";

// Every page loads on demand, in its own file (`lib/lazy.ts`).
const AccessPage = lazyComponent(() => import("./access-page"), "AccessPage");
const AiPage = lazyComponent(() => import("./ai-page"), "AiPage");
const AuditPage = lazyComponent(() => import("./audit-page"), "AuditPage");
const ModulesPage = lazyComponent(() => import("./modules-page"), "ModulesPage");
const UpdatesPage = lazyComponent(() => import("./updates-page"), "UpdatesPage");

/** `/admin`, the header's way in, opens the first page. */
const indexRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin",
  beforeLoad: () => {
    throw redirect({ to: "/admin/access", replace: true });
  },
});

const accessRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/access",
  validateSearch: z.object({
    access: z.enum(["without", "all"]).optional().catch(undefined),
  }),
  loader: code(AccessPage),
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
  getParentRoute: () => adminRoute,
  path: "/admin/audit",
  beforeLoad: requireRole("superadmin"),
  validateSearch: z.object({
    page: z.coerce.number().int().min(1).max(100_000).optional().catch(undefined),
  }),
  loader: code(AuditPage),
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
  getParentRoute: () => adminRoute,
  path: "/admin/ai",
  beforeLoad: requireRole("superadmin"),
  loader: code(AiPage),
  component: AiPage,
});

const modulesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/modules",
  loader: code(ModulesPage),
  component: ModulesPage,
});

const updatesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/updates",
  beforeLoad: requireRole("superadmin"),
  loader: code(UpdatesPage),
  component: UpdatesPage,
});
export const adminRoutes: AnyRoute[] = [
  indexRoute,
  updatesRoute,
  accessRoute,
  aiRoute,
  modulesRoute,
  auditRoute,
];
