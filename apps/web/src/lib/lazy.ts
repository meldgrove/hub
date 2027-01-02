import { lazyRouteComponent } from "@tanstack/react-router";

/*
 * Code that loads on demand, in its own file. `lazyComponent` shows a
 * component once its code is there; when the file is gone because a new
 * version was installed meanwhile, it loads the page again.
 */
export const lazyComponent = lazyRouteComponent;

type Preloadable = { preload?: () => Promise<unknown> | undefined };

/** Loads the code of these components; they then show at once. A failure shows when they render. */
export async function loadCode(components: readonly object[]) {
  await Promise.all(components.map((component) => (component as Preloadable).preload?.()));
}

/**
 * A route's `loader`: loads the code of its page before it shows, also when a link is hovered.
 * Data is read in `beforeLoad`, after the access checks: a click takes over a loader that a hover
 * started. Only without `preload`: on hover, an ended session would cover the page, an open form
 * could read its values again, and data would be kept for a page that the next person to sign in
 * might open.
 */
export const code =
  (...components: object[]) =>
  () =>
    loadCode(components);
