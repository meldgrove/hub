import { z } from "zod";

/**
 * The modules an admin can turn off, in the order the Hub shows them. The
 * rest of the Hub (overview, people, settings, administration) is always on.
 */
export const MODULES = ["connections", "brief", "logbook", "projects", "meetings", "handbook"] as const;
export const moduleIdSchema = z.enum(MODULES);
export type ModuleId = z.infer<typeof moduleIdSchema>;

/** What a module needs: it is off while one of these is off. */
export const MODULE_REQUIRES: Partial<Record<ModuleId, readonly ModuleId[]>> = {
  // The brief is written for people with a connected account, from their day.
  brief: ["connections"],
};

export const moduleStateSchema = z.object({
  id: moduleIdSchema,
  /** The admin's choice. New modules start on. */
  enabled: z.boolean(),
  /** Enabled, and every module it needs is active too. */
  active: z.boolean(),
});
export type ModuleState = z.infer<typeof moduleStateSchema>;

export const moduleListSchema = z.object({ modules: z.array(moduleStateSchema) });
export type ModuleList = z.infer<typeof moduleListSchema>;

export const moduleUpdateSchema = z.object({ enabled: z.boolean() });
export type ModuleUpdate = z.infer<typeof moduleUpdateSchema>;
