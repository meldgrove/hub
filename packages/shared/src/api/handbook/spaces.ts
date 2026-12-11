import { z } from "zod";
import { idSchema } from "../common";
import { MODULES } from "../modules";
import { KNOWLEDGE_SOURCE_PATTERN } from "../search";
import { pageTypeDefinitionSchema, propertyDefinitionSchema } from "../../handbook/page";
import { MAX_SPACE_SLUG_LENGTH, RESERVED_SPACE_SLUGS, SPACE_SLUG_PATTERN } from "../../handbook/paths";
import { spaceAccessSchema, spaceRoleSchema, spaceSourceSchema } from "../../handbook/roles";
import { spaceTemplateKeySchema } from "../../handbook/space-templates";
import { gitSettingsSchema, gitSourceSchema } from "./git";

export const spaceSlugSchema = z
  .string()
  .trim()
  .min(1, "Add a short name for the URL")
  .max(MAX_SPACE_SLUG_LENGTH)
  .regex(SPACE_SLUG_PATTERN, "Use lowercase letters, digits and dashes, e.g. people-and-culture")
  .refine((slug) => !RESERVED_SPACE_SLUGS.includes(slug), "The Hub uses this word; choose another");

/** What the signed-in person may do in a space (`spaceAbilities`). */
export const abilitiesSchema = z.object({
  editLive: z.boolean(),
  review: z.boolean(),
  manage: z.boolean(),
  manageOwners: z.boolean(),
  propose: z.boolean(),
  seeDrafts: z.boolean(),
  /** The space comes from GitHub: its pages change there. */
  readOnly: z.boolean(),
});

/** A team a space is for. */
export const spaceTeamSchema = z.object({ id: idSchema, name: z.string() });
export type SpaceTeam = z.infer<typeof spaceTeamSchema>;

export const spaceSummarySchema = z.object({
  id: idSchema,
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  archived: z.boolean(),
  /** pages: people write its pages; git: they come from a GitHub repository (read-only). */
  source: spaceSourceSchema,
  /** Who reads it: every member, or the people of `teams` (and its owners and editors). */
  access: spaceAccessSchema,
  /** The active teams it is for; empty for everyone. */
  teams: z.array(spaceTeamSchema),
  /** The live pages the viewer may see. */
  pageCount: z.number().int(),
  /** The signed-in person's role here; null for readers. */
  myRole: spaceRoleSchema.nullable(),
  /** The latest change of the space or of a page the viewer may see (live, or in the trash for editors). */
  updatedAt: z.string(),
});
export type SpaceSummary = z.infer<typeof spaceSummarySchema>;
export const spaceListSchema = z.object({ items: z.array(spaceSummarySchema) });
export const spaceListQuerySchema = z.object({
  /** Admins: include archived spaces. */
  archived: z.enum(["include", "only", "exclude"]).default("exclude"),
});

/**
 * A space's name for bots: bots of the knowledge API find its pages with it
 * in `sources`, like a module's ID, and see it as each result's source
 * (`itkb` for the IT knowledge base). Never a module's ID. Several spaces
 * may share one.
 */
export const spaceCollectionSchema = z
  .string()
  .trim()
  .regex(
    KNOWLEDGE_SOURCE_PATTERN,
    "Use lowercase letters, digits and dashes, starting with a letter, e.g. itkb",
  )
  .refine(
    (name) => !(MODULES as readonly string[]).includes(name),
    "This is the name of a module; choose another",
  );

/** Sets or removes (null) a space's name for bots (admins). */
export const spaceCollectionInputSchema = z.object({ collection: spaceCollectionSchema.nullable() });
export type SpaceCollectionInput = z.infer<typeof spaceCollectionInputSchema>;

/** Every space for admins, also those they may not read: no page counts. */
export const adminSpaceSchema = spaceSummarySchema.omit({ pageCount: true, myRole: true }).extend({
  owners: z.array(z.object({ id: idSchema, name: z.string() })),
  /** Its name for bots (`spaceCollectionSchema`); null: none. */
  collection: z.string().nullable(),
  /** For spaces from GitHub: the repository and its sync. */
  git: gitSourceSchema.nullable(),
});
export type AdminSpace = z.infer<typeof adminSpaceSchema>;
export const adminSpaceListSchema = z.object({
  items: z.array(adminSpaceSchema),
  /** The active teams to choose from. */
  teams: z.array(spaceTeamSchema),
});
export type AdminSpaceList = z.infer<typeof adminSpaceListSchema>;

export const MAX_SPACE_TEAMS = 50;
export const MAX_SPACE_OWNERS = 20;

const teamIdsSchema = z.array(idSchema).max(MAX_SPACE_TEAMS);

/** Every member, or chosen teams; at least one team then. */
export const spaceAccessInputSchema = z
  .object({ access: spaceAccessSchema, teamIds: teamIdsSchema.default([]) })
  .refine((value) => value.access === "everyone" || value.teamIds.length > 0, {
    message: "Choose at least one team",
    path: ["teamIds"],
  });
export type SpaceAccessInput = z.infer<typeof spaceAccessInputSchema>;

export const spaceSchema = spaceSummarySchema.extend({
  properties: z.array(propertyDefinitionSchema),
  pageTypes: z.array(pageTypeDefinitionSchema),
  abilities: abilitiesSchema,
  /** Open change sets of this space (open or in review) the viewer may see. */
  openChangeSets: z.number().int(),
  createdAt: z.string(),
  /** For spaces from GitHub: the repository and its sync (errors and skipped files for those who manage it). */
  git: gitSourceSchema.nullable(),
});
export type Space = z.infer<typeof spaceSchema>;

export const spaceCreateSchema = z
  .object({
    slug: spaceSlugSchema,
    name: z.string().trim().min(1, "Add a name").max(80),
    description: z.string().trim().max(500).default(""),
    /** What the space starts with: page types, properties and starter pages (`space-templates.ts`). */
    template: spaceTemplateKeySchema.default("blank"),
    /** A space from a GitHub repository: read-only, its pages come from there; no template. */
    git: gitSettingsSchema.optional(),
    access: spaceAccessSchema.default("everyone"),
    teamIds: teamIdsSchema.default([]),
    /** The people who own it (e.g. the team's lead). */
    ownerIds: z.array(idSchema).max(MAX_SPACE_OWNERS).default([]),
  })
  .refine((value) => value.access === "everyone" || value.teamIds.length > 0, {
    message: "Choose at least one team",
    path: ["teamIds"],
  });
export type SpaceCreate = z.infer<typeof spaceCreateSchema>;
/** What a client sends; fields with defaults may be left out (a space from GitHub has no template). */
export type SpaceCreateInput = z.input<typeof spaceCreateSchema>;

export const spaceUpdateSchema = z.object({
  name: z.string().trim().min(1, "Add a name").max(80).optional(),
  description: z.string().trim().max(500).optional(),
  properties: z.array(propertyDefinitionSchema).max(100).optional(),
  pageTypes: z.array(pageTypeDefinitionSchema).max(50).optional(),
});
export type SpaceUpdate = z.infer<typeof spaceUpdateSchema>;

export const spaceMemberSchema = z.object({
  userId: idSchema,
  email: z.string(),
  name: z.string(),
  role: spaceRoleSchema,
});
export type SpaceMember = z.infer<typeof spaceMemberSchema>;
export const spaceMemberListSchema = z.object({ items: z.array(spaceMemberSchema) });

/** Adds a person or changes their role. */
export const spaceMemberPutSchema = z.object({ role: spaceRoleSchema });
export type SpaceMemberPut = z.infer<typeof spaceMemberPutSchema>;

/** An uploaded file. `markdown` is ready to paste into a page. */
export const fileInfoSchema = z.object({
  id: idSchema,
  name: z.string(),
  contentType: z.string(),
  size: z.number().int(),
  url: z.string(),
  markdown: z.string(),
});
export type FileInfo = z.infer<typeof fileInfoSchema>;
