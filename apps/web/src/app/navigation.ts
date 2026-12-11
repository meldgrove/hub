import { hasRole, type Role } from "@hub/shared/roles";
import type { Locale } from "@/i18n";
import { defineMessages } from "@/i18n";
import type { NavGroup, NavItem } from "@/ui/components/app-frame";
import type { ModuleLink, WebModule } from "./modules";

export const navMessages = defineMessages({
  en: { hub: "Hub", admin: "Administration", settings: "My settings", people: "People" },
  de: { hub: "Hub", admin: "Verwaltung", settings: "Meine Einstellungen", people: "Personen" },
});

const itemsOf = (links: ModuleLink[], role: Role | null, locale: Locale): NavItem[] =>
  links
    .filter((link) => !link.role || hasRole(role, link.role))
    .sort((a, b) => a.order - b.order)
    .map((link) => ({ label: link.label[locale], href: link.to, shortcut: link.shortcut }));

/**
 * The sidebar: the main group from the modules' `nav`, then Administration
 * from their `admin` (admins only). The server checks access too.
 */
export function navigationFor(modules: readonly WebModule[], role: Role | null, locale: Locale): NavGroup[] {
  const t = navMessages[locale];
  const groups: NavGroup[] = [
    {
      label: t.hub,
      items: itemsOf(
        modules.flatMap((module) => module.nav ?? []),
        role,
        locale,
      ),
    },
  ];
  if (hasRole(role, "admin")) {
    groups.push({
      label: t.admin,
      items: itemsOf(
        modules.flatMap((module) => module.admin ?? []),
        role,
        locale,
      ),
    });
  }
  return groups.filter((group) => group.items.length > 0);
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
