import { z } from "zod";
import { idSchema, pageQuerySchema } from "./common";
import { roleSchema } from "../roles";
import { localeSchema, timeZoneSchema } from "../locale";
import { moduleIdSchema } from "./modules";

/** A team from a group or a local assignment. */
export const teamSchema = z.object({ id: idSchema, name: z.string() });
export type Team = z.infer<typeof teamSchema>;

export const meSchema = z.object({
  id: idSchema,
  /** The login host owns passkeys and display names for native IAM. */
  nativeAccountUrl: z.url().optional(),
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

/** Sent only for native IAM, via a form POST to keep the hint out of URLs. */
export const nativeLogoutSchema = z.object({
  url: z.url(),
  id_token_hint: z.string().min(1),
  post_logout_redirect_uri: z.url(),
});
export type NativeLogout = z.infer<typeof nativeLogoutSchema>;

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
  /** Null: no role assigned. */
  role: roleSchema.nullable(),
  /** Only shown to admins in local assignment mode. */
  localSubject: z.string().nullable().optional(),
  roleSource: z.enum(["directory", "sign_in", "local"]).nullable(),
  roleCheckedAt: z.string().nullable(),
  lastSignInAt: z.string().nullable(),
  createdAt: z.string(),
  teams: z.array(teamSchema),
});
export type User = z.infer<typeof userSchema>;
/** An admin can assign a local role only to the OIDC subject they reviewed. */
export const localAssignmentSchema = z
  .strictObject({
    subject: z.string().min(1).max(255),
    role: roleSchema.nullable(),
    teams: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(100)
          .regex(/^[^,\p{Cc}]+$/u),
      )
      .max(50),
  })
  .refine(
    (value) =>
      (value.role || !value.teams.length) &&
      new Set(value.teams.map((name) => name.toLowerCase())).size === value.teams.length,
  );
export type LocalAssignment = z.infer<typeof localAssignmentSchema>;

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
