import type { Role } from "@hub/shared/roles";
import { defineMessages } from "@/i18n";

export const navMessages = defineMessages({
  en: {
    hub: "Hub",
    overview: "Overview",
    logbook: "Logbook",
    people: "People",
    admin: "Administration",
    access: "Access",
    ai: "AI model",
    logbookSettings: "Logbook settings",
    audit: "Audit log",
  },
  de: {
    hub: "Hub",
    overview: "Übersicht",
    logbook: "Logbuch",
    people: "Personen",
    admin: "Verwaltung",
    access: "Zugriff",
    ai: "KI-Modell",
    logbookSettings: "Logbuch-Einstellungen",
    audit: "Protokoll",
  },
});

export type NavKey = keyof typeof navMessages.en;
/** `shortcut`: "G then this letter" opens the page (main pages only, each letter once). */
export type NavItem = { key: NavKey; to: string; role?: Role; shortcut?: string };
export type NavGroup = { key: NavKey; items: NavItem[]; role: Role };

/** The sidebar, as text. Each group and item shows from its role up; the server checks access too. */
export const NAVIGATION: NavGroup[] = [
  {
    key: "hub",
    role: "member",
    items: [
      { key: "overview", to: "/", shortcut: "o" },
      { key: "logbook", to: "/logbook", shortcut: "l" },
      { key: "people", to: "/people", shortcut: "p" },
    ],
  },
  {
    key: "admin",
    role: "admin",
    items: [
      { key: "access", to: "/admin/access" },
      { key: "ai", to: "/admin/ai" },
      { key: "logbookSettings", to: "/admin/logbook" },
      { key: "audit", to: "/admin/audit" },
    ],
  },
];

export type Crumb = { label: string; href?: string };

/**
 * Where a page sits: the sidebar item it belongs to, and a link back to it
 * from the pages below it. Pages outside the sidebar (settings) pass their own.
 */
export function breadcrumbsFor(pathname: string, items: { label: string; href: string }[]): Crumb[] {
  const item = items
    .filter(
      (candidate) =>
        pathname === candidate.href || (candidate.href !== "/" && pathname.startsWith(`${candidate.href}/`)),
    )
    .sort((a, b) => b.href.length - a.href.length)[0];
  if (!item) return [];
  if (pathname === item.href) return [{ label: item.label }];
  return [{ label: item.label, href: item.href }];
}
