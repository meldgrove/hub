import { createElement, lazy, Suspense } from "react";
import { GitPullRequestArrow } from "lucide-react";
import type { WebModule } from "@/app/modules";
import { ReviewTitle } from "./agenda";
import { adminRoutes, rootRoutes, routes } from "./routes";

const LazyTasks = lazy(() => import("./tasks").then((module) => ({ default: module.HandbookTasks })));

/** The section on My tasks, loaded on demand like the pages; nothing shows until it is there. */
function HandbookTasks() {
  return createElement(Suspense, { fallback: null }, createElement(LazyTasks));
}

/**
 * The Handbook: spaces of pages for everyone or for teams, their history,
 * change sets and the editors (`docs/handbook.md`). Its pages load on
 * demand (`routes.tsx`).
 */
export const handbookModule: WebModule = {
  id: "handbook",
  name: { en: "Handbook", de: "Handbuch" },
  description: {
    en: "Spaces of pages for everyone or for teams. Editors change them; others and AI apps suggest changes for review.",
    de: "Bereiche mit Seiten für alle oder für Teams. Redakteure ändern sie, alle anderen und KI-Apps schlagen Änderungen zur Prüfung vor.",
  },
  routes,
  rootRoutes,
  adminRoutes,
  nav: [{ to: "/handbook", label: { en: "Handbook", de: "Handbuch" }, order: 25, shortcut: "h" }],
  admin: [{ to: "/admin/handbook", label: { en: "Handbook spaces", de: "Handbuch-Bereiche" }, order: 45 }],
  tasks: [{ id: "handbook", Component: HandbookTasks }],
  agenda: [
    {
      source: "handbook",
      name: { en: "Handbook", de: "Handbuch" },
      icon: GitPullRequestArrow,
      Title: ReviewTitle,
    },
  ],
};
