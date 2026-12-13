import { z } from "zod";

/** Where roles and teams come from, and how the last sync went. */
export const directoryStatusSchema = z.object({
  mode: z.enum(["keycloak", "oidc", "local", "native"]),
  groups: z.object({
    member: z.string().nullable(),
    admin: z.string().nullable(),
    superadmin: z.string().nullable(),
    /** The parent group whose direct subgroups are teams; null: no teams. */
    teams: z.string().nullable(),
  }),
  syncMinutes: z.number().int().nullable(),
  lastSync: z
    .object({
      at: z.string(),
      ok: z.boolean(),
      message: z.string(),
      people: z.number().int(),
      /** People left out because their account belongs to another identity-provider user. */
      skipped: z.number().int(),
    })
    .nullable(),
});
export type DirectoryStatus = z.infer<typeof directoryStatusSchema>;
