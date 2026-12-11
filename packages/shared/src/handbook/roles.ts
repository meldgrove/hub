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
 * - A space from GitHub is read-only: its pages change in the repository
 *   (docs/handbook.md, "Spaces from GitHub"). Its owners still manage its
 *   name, description and editors; its editors see its drafts.
 */
export const SPACE_ROLES = ["owner", "editor"] as const;
export const spaceRoleSchema = z.enum(SPACE_ROLES);
export type SpaceRole = z.infer<typeof spaceRoleSchema>;

/** Who reads a space: every member, or the people of chosen teams (and its owners and editors). */
export const SPACE_ACCESS = ["everyone", "teams"] as const;
export const spaceAccessSchema = z.enum(SPACE_ACCESS);
export type SpaceAccess = z.infer<typeof spaceAccessSchema>;

/** Through which way a change was made; shown in histories. `git`: a sync from GitHub. */
export const VIAS = ["web", "mcp", "merge", "revert", "restore", "git"] as const;
export const viaSchema = z.enum(VIAS);
export type Via = z.infer<typeof viaSchema>;

/** Where a space's pages come from: people write them, or a GitHub repository (read-only). */
export const SPACE_SOURCES = ["pages", "git"] as const;
export const spaceSourceSchema = z.enum(SPACE_SOURCES);
export type SpaceSource = z.infer<typeof spaceSourceSchema>;

/** How the author of a change set worked: in the web app, through an AI app, or with a command on the server. */
export const CHANNELS = ["web", "mcp", "cli"] as const;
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
  /** The space comes from GitHub: nobody changes its pages here (no edits, suggestions or reviews). */
  readOnly: boolean;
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
  /** The space comes from GitHub. */
  readOnly?: boolean;
}): Abilities {
  const editor = input.role === "owner" || input.role === "editor";
  const owner = input.role === "owner";
  const readOnly = input.readOnly ?? false;
  const locked = (input.archived ?? false) || readOnly;
  return {
    editLive: editor && !input.agent && !locked,
    review: editor && !input.agent && !locked,
    manage: (owner || input.isAdmin) && !input.agent,
    manageOwners: input.isAdmin && !input.agent,
    propose: !locked,
    seeDrafts: editor,
    readOnly,
  };
}
