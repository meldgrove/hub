import type { WebModule } from "@/app/modules";
import { adminRoutes } from "./routes";

/** Administration: access, the AI model, the modules and the audit log. */
export const adminModule: WebModule = {
  id: "admin",
  core: true,
  adminRoutes,
  admin: [
    { to: "/admin/access", label: { en: "Access", de: "Zugriff" }, order: 10 },
    { to: "/admin/ai", role: "superadmin", label: { en: "AI model", de: "KI-Modell" }, order: 20 },
    { to: "/admin/modules", label: { en: "Modules", de: "Module" }, order: 30 },
    { to: "/admin/updates", role: "superadmin", label: { en: "Updates", de: "Updates" }, order: 40 },
    { to: "/admin/audit", role: "superadmin", label: { en: "Audit log", de: "Protokoll" }, order: 90 },
  ],
};
