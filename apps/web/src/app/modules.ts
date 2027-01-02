import { createContext, useContext, type ComponentType } from "react";
import type { AnyRoute } from "@tanstack/react-router";
import type { AgendaItem, AgendaSourceId } from "@hub/shared/api/agenda";
import type { ModuleId } from "@hub/shared/api/modules";
import type { SourceState } from "@hub/shared/api/overview";
import type { Role } from "@hub/shared/roles";
import type { Locale } from "@/i18n";
import { useMe } from "@/hooks/use-me";
import { loadCode } from "@/lib/lazy";

/** A text in every language, for parts the frame shows (sidebars, administration). */
export type Labels = Record<Locale, string>;

/** A sidebar entry. `order` sorts the entries of a group across modules. */
export type ModuleLink = {
  to: string;
  label: Labels;
  order: number;
  /** "G then this letter" opens the page (main pages only, each letter once). */
  shortcut?: string;
  /** Shown from this role up (the server checks access too). */
  role?: Role;
};

/**
 * A card on the overview: `header` next to the greeting, `top` first under
 * Today (the brief), `today` after it (the meetings). "Needs you today"
 * follows, from the agenda parts.
 */
export type OverviewPart = { id: string; place: "header" | "top" | "today"; Component: ComponentType };

/**
 * How the overview shows a source of the agenda the module offers (its
 * server part): the source's name and icon on each item, the item's first
 * line (default: its title), more below it, and what to show when the
 * source cannot be read (default: nothing), e.g. a Connect button.
 */
export type AgendaPart = {
  source: AgendaSourceId;
  name: Labels;
  icon: ComponentType<{ className?: string }>;
  Title?: ComponentType<{ item: AgendaItem }>;
  /** An action beside the item, separate from the link to the original. */
  Action?: ComponentType<{ item: AgendaItem }>;
  State?: ComponentType<{ state: Exclude<SourceState, "ok"> }>;
  /** More about an item, below it (default: nothing), e.g. a meeting's prep. */
  Details?: ComponentType<{ item: AgendaItem }>;
  /** How long a read stays fresh, for sources outside the Hub (default 0: read on every visit). */
  staleTime?: number;
  /** Check for changes while this source has items on the visible overview. */
  watch?: { interval: number; revision: (signal: AbortSignal) => Promise<string | null> };
};

/** A card on My settings, below the person's own settings. */
export type SettingsPart = { id: string; Component: ComponentType };

/** A section on My tasks (`/tasks`): what the module asks of the signed-in person. */
export type TasksPart = { id: string; Component: ComponentType };

type Parts = {
  /** Pages: children of `appRoute`, or of `moduleRoute(id)` for a module that can be turned off. */
  routes?: AnyRoute[];
  /** Pages outside the frame (children of `rootRoute`), e.g. a consent screen; they check sign-in themselves. */
  rootRoutes?: AnyRoute[];
  /** Pages of the administration at `/admin/…`: children of `adminRoute`, or of `adminModuleRoute(id)`. */
  adminRoutes?: AnyRoute[];
  /** Entries in the Hub's sidebar. */
  nav?: ModuleLink[];
  /** Entries in the administration's sidebar (admins only). */
  admin?: ModuleLink[];
  overview?: OverviewPart[];
  settings?: SettingsPart[];
  /** Sections on My tasks, e.g. the Logbook's proposals waiting for the person. */
  tasks?: TasksPart[];
  /** Sources of the agenda (the overview's "Needs you today"). */
  agenda?: AgendaPart[];
};

/**
 * A part of the Hub (`docs/architecture.md`, Modules). Core modules are
 * always on; admins can turn off the others (`MODULES` in
 * `@hub/shared/api/modules`), which then disappear for everyone.
 */
export type WebModule = Parts &
  (
    | { id: ModuleId; core?: false; name: Labels; description: Labels }
    | {
        id: string;
        core: true;
        name?: undefined;
        description?: undefined;
        headerAction?: ComponentType<{ compact?: boolean }>;
      }
  );
export type SwitchableModule = Extract<WebModule, { core?: false }>;

/** Every module; `router.tsx` provides them. */
export const ModulesContext = createContext<readonly WebModule[]>([]);

/** A single illustration covers the empty Overview sections on a clear Monday. */
export const ClearMondayContext = createContext(false);
export const useClearMonday = () => useContext(ClearMondayContext);

/** Every module, also those that are off (Administration → Modules). */
export function useAllModules(): readonly WebModule[] {
  return useContext(ModulesContext);
}

/** The modules the signed-in person sees: the core and the active ones. */
export function useModules(): WebModule[] {
  const all = useContext(ModulesContext);
  const { modules } = useMe();
  return all.filter((module) => module.core || modules.includes(module.id));
}

/**
 * Loads the code of the cards and sections a page shows, from the active
 * modules, all at once: a page's `loader` calls it, so they show together
 * with the page. `active`: `modules` of `/me`.
 */
export function loadParts(
  modules: readonly WebModule[],
  active: readonly ModuleId[],
  parts: (module: WebModule) => readonly object[],
) {
  return loadCode(
    modules.filter((module) => module.core || active.includes(module.id)).flatMap((module) => parts(module)),
  );
}
