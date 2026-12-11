import { z } from "zod";
import { idSchema, pageQuerySchema } from "./common";
import { roleSchema } from "../roles";
import { localeSchema, timeZoneSchema } from "../locale";
import { moduleIdSchema } from "./modules";

/** A team: a subgroup of the teams group at the identity provider. */
export const teamSchema = z.object({ id: idSchema, name: z.string() });
export type Team = z.infer<typeof teamSchema>;

export const meSchema = z.object({
  id: idSchema,
  email: z.string(),
  name: z.string(),
  role: roleSchema,
  image: z.string().nullable(),
  locale: localeSchema,
  /** Null until the person or their browser sets one (the first visit takes the browser's). */
  timeZone: z.string().nullable(),
  teams: z.array(teamSchema),
  /** The modules that are active (`api/modules.ts`); the rest of the Hub is always on. */
  modules: z.array(moduleIdSchema),
});
export type Me = z.infer<typeof meSchema>;

export const meUpdateSchema = z.object({
  locale: localeSchema.optional(),
  timeZone: timeZoneSchema.optional(),
});
export type MeUpdate = z.infer<typeof meUpdateSchema>;

/** A person everyone with access can see: the people list. */
export const personSchema = z.object({
  id: idSchema,
  name: z.string(),
  email: z.string(),
  image: z.string().nullable(),
  teams: z.array(teamSchema),
});
export type Person = z.infer<typeof personSchema>;

export const peopleQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  team: idSchema.optional(),
});
export const peopleListSchema = z.object({ items: z.array(personSchema), teams: z.array(teamSchema) });
export type PeopleList = z.infer<typeof peopleListSchema>;

/** A person as admins see them: with their access and where it came from. */
export const userSchema = z.object({
  id: idSchema,
  email: z.string(),
  name: z.string(),
  /** Null: no access (in none of the groups). */
  role: roleSchema.nullable(),
  /** Listed in ADMIN_EMAILS: always an admin. */
  fromEnvironment: z.boolean(),
  /** Where the role came from: the directory sync, the last sign-in, or ADMIN_EMAILS. */
  roleSource: z.enum(["directory", "sign_in", "environment"]).nullable(),
  roleCheckedAt: z.string().nullable(),
  lastSignInAt: z.string().nullable(),
  createdAt: z.string(),
  teams: z.array(teamSchema),
});
export type User = z.infer<typeof userSchema>;
export const userListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  access: z.enum(["with", "without", "all"]).default("with"),
});
export const userListSchema = z.object({ items: z.array(userSchema) });

export const auditEntrySchema = z.object({
  id: idSchema,
  createdAt: z.string(),
  actorEmail: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  /** Short description, e.g. 'Synced the directory'. Never contains secrets. */
  summary: z.string(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;
export const auditListQuerySchema = pageQuerySchema;
export const auditListSchema = z.object({ items: z.array(auditEntrySchema), total: z.number().int() });

/** Public: what the sign-in page shows. */
export const authConfigSchema = z.object({
  appName: z.string(),
  providerName: z.string(),
});
export type AuthConfig = z.infer<typeof authConfigSchema>;
