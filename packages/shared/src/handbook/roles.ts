import { z } from "zod";

/**
 * Who may do what in the Handbook (docs/handbook.md, "Who may do what"):
 *
 * - A space is for everyone or for chosen teams. Its readers read its pages
 *   and suggest changes as change sets.
 * - Space editors also edit pages live, see drafts, and review, merge and
 *   revert change sets. Space owners also choose the editors and set up the
 *   space.
 * - Admins create and archive spaces, choose their teams and owners, and
 *   change their settings. They read and edit pages like everyone else: as
 *   readers, or as owners or editors of the space.
 * - AI apps act for their person and write only into change sets; they
 *   never edit live, merge or change a space.
 */
export const SPACE_ROLES = ["owner", "editor"] as const;
export const spaceRoleSchema = z.enum(SPACE_ROLES);
export type SpaceRole = z.infer<typeof spaceRoleSchema>;

/** Who reads a space: every member, or the people of chosen teams (and its owners and editors). */
export const SPACE_ACCESS = ["everyone", "teams"] as const;
export const spaceAccessSchema = z.enum(SPACE_ACCESS);
export type SpaceAccess = z.infer<typeof spaceAccessSchema>;

/** Through which way a change was made; shown in histories. */
export const VIAS = ["web", "mcp", "merge", "revert", "restore"] as const;
export const viaSchema = z.enum(VIAS);
export type Via = z.infer<typeof viaSchema>;

/** How the author of a change set worked: in the web app or through an AI app. */
export const CHANNELS = ["web", "mcp"] as const;
export type Channel = (typeof CHANNELS)[number];

export type Abilities = {
  /** Edit pages live (create, edit, move, delete, restore). */
  editLive: boolean;
  /** Merge, revert and request changes on change sets. */
  review: boolean;
  /** Settings, members, properties and page types of the space (owners and admins). */
  manage: boolean;
  /** Choose the space's owners, teams and access (admins only). */
  manageOwners: boolean;
  /** Create and change change sets (suggestions). */
  propose: boolean;
  /** See draft pages. */
  seeDrafts: boolean;
};

/**
 * What a person may do in a space they may read.
 * `agent`: an AI app acting for the person only proposes.
 */
export function spaceAbilities(input: {
  isAdmin: boolean;
  role: SpaceRole | null;
  agent: boolean;
  archived?: boolean;
}): Abilities {
  const editor = input.role === "owner" || input.role === "editor";
  const owner = input.role === "owner";
  const archived = input.archived ?? false;
  return {
    editLive: editor && !input.agent && !archived,
    review: editor && !input.agent && !archived,
    manage: (owner || input.isAdmin) && !input.agent,
    manageOwners: input.isAdmin && !input.agent,
    propose: !archived,
    seeDrafts: editor,
  };
}
