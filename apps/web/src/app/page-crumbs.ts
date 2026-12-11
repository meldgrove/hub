import { createContext, useContext, useEffect } from "react";
import type { Crumb } from "./navigation";

/** The steps a page names below its sidebar item, for the address they belong to. */
export type PageCrumbs = { pathname: string; crumbs: Crumb[] };

/** Set by the app frame (`AppLayout`); pages call `usePageCrumbs`. */
export const PageCrumbsContext = createContext<(crumbs: PageCrumbs | null) => void>(() => undefined);

/**
 * Names the steps between the sidebar item and the page in the breadcrumbs,
 * e.g. a Handbook page's space and the pages above it. They count only at
 * `pathname`, so a page that is gone never leaves its steps behind.
 */
export function usePageCrumbs(pathname: string, crumbs: Crumb[]) {
  const set = useContext(PageCrumbsContext);
  const key = JSON.stringify(crumbs);
  useEffect(() => {
    set({ pathname, crumbs: JSON.parse(key) as Crumb[] });
    return () => set(null);
  }, [set, pathname, key]);
}
