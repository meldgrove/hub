import type { Page } from "@hub/shared/api/handbook/pages";
import { pageUrl } from "@hub/shared/handbook/paths";
import type { Crumb } from "@/app/navigation";

/** Where the Handbook's pages live; the sidebar's entry. */
export const HANDBOOK = "/handbook";

/** The Handbook's own screens below /handbook/ (reserved, so no space can take their names). */
const SCREENS = ["changes", "tags"] as const;
type Screen = (typeof SCREENS)[number];

/** What a path shows that its breadcrumbs name: a space, one of its pages, a page's history, or a screen. */
export type Place =
  | { kind: "screen"; screen: Screen; rest: string }
  | { kind: "space"; space: string; screen?: string }
  | { kind: "page"; space: string; path: string }
  | { kind: "history"; pageId: string; revision?: number };

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export function placeOf(pathname: string): Place | null {
  const history = /^\/handbook\/pages\/([^/]+)\/history(?:\/(\d+))?\/?$/.exec(pathname);
  if (history) {
    return { kind: "history", pageId: history[1]!, revision: history[2] ? Number(history[2]) : undefined };
  }
  const match = /^\/handbook\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (!match) return null;
  const first = match[1]!;
  const rest = (match[2] ?? "").replace(/\/+$/, "");
  if ((SCREENS as readonly string[]).includes(first)) {
    return { kind: "screen", screen: first as Screen, rest: decoded(rest) };
  }
  if (first === "pages") return null;
  if (!rest) return { kind: "space", space: first };
  // The space's own screens use /handbook/<space>/-/…, which no page path can start with.
  if (rest.startsWith("-/")) return { kind: "space", space: first, screen: rest.slice(2) };
  return { kind: "page", space: first, path: rest };
}

export type CrumbLabels = {
  changes: string;
  tags: string;
  spaceScreens: Record<string, string>;
  history: string;
  revision: (number: number) => string;
};

type PageTrail = Pick<Page, "id" | "space" | "spaceName" | "path" | "title" | "breadcrumbs">;

/**
 * The steps below the sidebar's "Handbook" to the current page: a page
 * leads from its space through the pages above it (the frame shows the last
 * steps); a change set appears by its number. `space` and `page` are the
 * data of the current path once loaded.
 */
export function handbookCrumbs(
  pathname: string,
  context: { labels: CrumbLabels; space?: { slug: string; name: string }; page?: PageTrail },
): Crumb[] {
  const { labels, page } = context;
  const place = placeOf(pathname);
  if (!place) return [];

  if (place.kind === "screen") {
    const label = labels[place.screen];
    if (!place.rest) return [{ label }];
    const parent = { label, href: `${HANDBOOK}/${place.screen}` };
    if (place.screen === "changes")
      return /^\d+$/.test(place.rest) ? [parent, { label: `#${place.rest}` }] : [parent];
    return [parent, { label: place.rest }];
  }

  if (place.kind === "page" || place.kind === "history") {
    const spaceSlug = page?.space ?? (place.kind === "page" ? place.space : undefined);
    const spaceName =
      page?.spaceName ?? (context.space?.slug === spaceSlug ? context.space?.name : undefined);
    const spaceCrumb = spaceSlug && spaceName ? [{ label: spaceName, href: pageUrl(spaceSlug, "") }] : [];
    if (!page) return spaceCrumb;
    const trail: Crumb[] = [
      ...spaceCrumb,
      ...page.breadcrumbs.map((crumb) => ({ label: crumb.title, href: pageUrl(crumb.space, crumb.path) })),
    ];
    if (place.kind === "page") return [...trail, { label: page.title }];
    const pageCrumb = { label: page.title, href: pageUrl(page.space, page.path) };
    if (place.revision === undefined) return [...trail, pageCrumb, { label: labels.history }];
    return [
      ...trail,
      pageCrumb,
      { label: labels.history, href: `${HANDBOOK}/pages/${page.id}/history` },
      { label: labels.revision(place.revision) },
    ];
  }

  const name = context.space?.slug === place.space ? context.space.name : undefined;
  if (!name) return [];
  if (!place.screen) return [{ label: name }];
  const screen = labels.spaceScreens[place.screen];
  const href = pageUrl(place.space, "");
  return screen ? [{ label: name, href }, { label: screen }] : [{ label: name, href }];
}
