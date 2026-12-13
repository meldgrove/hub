import { createRoute, redirect, type AnyRoute } from "@tanstack/react-router";
import { z } from "zod";
import { UpdatesSettingsCard } from "@meldgrove/ui/updates";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { requireRole } from "@/routes/app";
import { adminRoute } from "@/routes/admin";
import { AccessPage } from "./access-page";
import { AiPage } from "./ai-page";
import { AuditPage } from "./audit-page";
import { ModulesPage } from "./modules-page";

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
  component: AiPage,
});

const modulesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/modules",
  component: ModulesPage,
});

const updatesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/updates",
  beforeLoad: requireRole("superadmin"),
  component: () => (
    <Page className="max-w-3xl">
      <PageHeader title="Updates" />
      <UpdatesSettingsCard repairCommand="sudo ./meldgrove repair hub" />
    </Page>
  ),
});
export const adminRoutes: AnyRoute[] = [
  indexRoute,
  updatesRoute,
  accessRoute,
  aiRoute,
  modulesRoute,
  auditRoute,
];
