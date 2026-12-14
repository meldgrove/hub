import { hasRole, type Role } from "@hub/shared/roles";
import type { Locale } from "@/i18n";
import { defineMessages } from "@/i18n";
import type { NavGroup, NavItem } from "@meldgrove/ui/app-frame";
import type { ModuleLink, WebModule } from "./modules";

export const navMessages = defineMessages({
  en: {
    hub: "Hub",
    admin: "Administration",
    openAdmin: "Open the administration",
    backToHub: "Back to Hub",
    backToApp: "Back to {app}",
    closeAdmin: "Close the administration",
    settings: "My settings",
    people: "People",
    search: "Search",
  },
  de: {
    hub: "Hub",
    admin: "Verwaltung",
    openAdmin: "Verwaltung öffnen",
    backToHub: "Zurück zum Hub",
    backToApp: "Zurück zu {app}",
    closeAdmin: "Verwaltung schließen",
    settings: "Meine Einstellungen",
    people: "Personen",
    search: "Suche",
  },
});

const itemsOf = (links: ModuleLink[], role: Role | null, locale: Locale): NavItem[] =>
  links
    .filter((link) => !link.role || hasRole(role, link.role))
    .sort((a, b) => a.order - b.order)
    .map((link) => ({ label: link.label[locale], href: link.to, shortcut: link.shortcut }));

/** The Hub's sidebar, from the modules' `nav`. The server checks access too. */
export function navigationFor(modules: readonly WebModule[], role: Role | null, locale: Locale): NavGroup[] {
  const items = itemsOf(
    modules.flatMap((module) => module.nav ?? []),
    role,
    locale,
  );
  return items.length > 0 ? [{ label: navMessages[locale].hub, items }] : [];
}

/** The administration's sidebar, from the modules' `admin` (admins only; `routes/admin.tsx`). */
export function adminNavigationFor(
  modules: readonly WebModule[],
  role: Role | null,
  locale: Locale,
): NavGroup[] {
  if (!hasRole(role, "admin")) return [];
  const items = itemsOf(
    modules.flatMap((module) => module.admin ?? []),
    role,
    locale,
  );
  return items.length > 0 ? [{ items }] : [];
}

export type Crumb = { label: string; href?: string };

/**
 * Where a page sits: the sidebar item it belongs to, and a link back to it
 * from the pages below it, followed by the steps the page names itself
 * (`below`, `usePageCrumbs`). Pages outside the sidebar (settings) pass their own.
 */
export function breadcrumbsFor(
  pathname: string,
  items: { label: string; href: string }[],
  below: Crumb[] = [],
): Crumb[] {
  const item = items
    .filter(
      (candidate) =>
        pathname === candidate.href || (candidate.href !== "/" && pathname.startsWith(`${candidate.href}/`)),
    )
    .sort((a, b) => b.href.length - a.href.length)[0];
  if (!item) return [];
  if (pathname === item.href) return [{ label: item.label }];
  return [{ label: item.label, href: item.href }, ...below];
}
