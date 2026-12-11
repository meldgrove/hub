import { createContext, useContext, type ComponentType } from "react";
import type { AnyRoute } from "@tanstack/react-router";
import type { ModuleId } from "@hub/shared/api/modules";
import type { Role } from "@hub/shared/roles";
import type { Locale } from "@/i18n";
import { useMe } from "@/hooks/use-me";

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
 * A card on the overview: `header` next to the greeting, `top` across the
 * whole width, `grid` in the two columns below.
 */
export type OverviewPart = { id: string; place: "header" | "top" | "grid"; Component: ComponentType };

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
};

/**
 * A part of the Hub (`docs/architecture.md`, Modules). Core modules are
 * always on; admins can turn off the others (`MODULES` in
 * `@hub/shared/api/modules`), which then disappear for everyone.
 */
export type WebModule = Parts &
  (
    | { id: ModuleId; core?: false; name: Labels; description: Labels }
    | { id: string; core: true; name?: undefined; description?: undefined }
  );
export type SwitchableModule = Extract<WebModule, { core?: false }>;

/** Every module; `router.tsx` provides them. */
export const ModulesContext = createContext<readonly WebModule[]>([]);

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
