import { and, eq, exists, or, sql, type SQL } from "drizzle-orm";
import type { SpaceSchema } from "@hub/shared/handbook/page";
import { spaceAbilities, spaceRoleSchema, type Abilities, type SpaceRole } from "@hub/shared/handbook/roles";
import type { DbOrTx } from "../../../db/client";
import { teams, userTeams } from "../../../db/schema";
import { spaceMembers, spaces, spaceTeams } from "../schema";
import type { Principal } from "../principal";
import { forbidden, notFound } from "../../../http/errors";

export type SpaceRow = typeof spaces.$inferSelect;

/** The properties and page types pages of a space are checked against. */
export function schemaOf(space: Pick<SpaceRow, "properties" | "pageTypes">): SpaceSchema {
  return { properties: space.properties, pageTypes: space.pageTypes };
}

/** A space by slug; 404 when unknown. Archived spaces are returned (read-only). */
export async function getSpace(db: DbOrTx, slug: string): Promise<SpaceRow> {
  const [space] = await db.select().from(spaces).where(eq(spaces.slug, slug));
  if (!space) throw notFound("No such space");
  return space;
}

export async function getSpaceById(db: DbOrTx, id: string): Promise<SpaceRow> {
  const [space] = await db.select().from(spaces).where(eq(spaces.id, id));
  if (!space) throw notFound("No such space");
  return space;
}

/** A stored membership role; null for anything that is not one (a reader). */
export function roleFrom(value: unknown): SpaceRole | null {
  return spaceRoleSchema.safeParse(value).data ?? null;
}

/** The principal's role in a space: owner, editor, or null (reader). */
export async function spaceRoleOf(
  db: DbOrTx,
  principal: Principal,
  spaceId: string,
): Promise<SpaceRole | null> {
  const [row] = await db
    .select({ role: spaceMembers.role })
    .from(spaceMembers)
    .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, principal.id)));
  return roleFrom(row?.role);
}

/** The space comes from GitHub: its pages change there, never here. */
export function isGitSpace(space: Pick<SpaceRow, "source">): boolean {
  return space.source === "git";
}

/** Why nothing changes in a space from GitHub. */
export const READ_ONLY_MESSAGE = "This space comes from GitHub; change its pages there";

export function abilitiesOf(
  principal: Principal,
  role: SpaceRole | null,
  space: Pick<SpaceRow, "archivedAt" | "source">,
): Abilities {
  return spaceAbilities({
    isAdmin: principal.isAdmin,
    role,
    agent: principal.agent,
    archived: space.archivedAt !== null,
    readOnly: isGitSpace(space),
  });
}

/**
 * SQL condition on `handbook_spaces`: the person may read the space. A
 * space is for everyone, or for its teams (the person is in an active one)
 * and its owners and editors. Admins read like everyone else.
 */
export function readableSpace(
  personId: string,
  space: { id: SQL | typeof spaces.id; access: SQL | typeof spaces.access } = spaces,
): SQL {
  const member = exists(
    sql`(select 1 from ${spaceMembers} where ${spaceMembers.spaceId} = ${space.id} and ${spaceMembers.userId} = ${personId})`,
  );
  const inTeam = exists(
    sql`(select 1 from ${spaceTeams} join ${userTeams} on ${userTeams.teamId} = ${spaceTeams.teamId}
      join ${teams} on ${teams.id} = ${spaceTeams.teamId} and ${teams.isActive}
      where ${spaceTeams.spaceId} = ${space.id} and ${userTeams.userId} = ${personId})`,
  );
  return or(eq(sql`${space.access}`, "everyone"), member, inTeam)!;
}

/** The IDs of the spaces the person may read, archived ones included. */
export async function readableSpaceIds(db: DbOrTx, personId: string): Promise<Set<string>> {
  const rows = await db.select({ id: spaces.id }).from(spaces).where(readableSpace(personId));
  return new Set(rows.map((row) => row.id));
}

/** The person may read this space. */
export async function canReadSpace(db: DbOrTx, personId: string, spaceId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: spaces.id })
    .from(spaces)
    .where(and(eq(spaces.id, spaceId), readableSpace(personId)));
  return Boolean(row);
}

export type SpaceContext = {
  space: SpaceRow;
  role: SpaceRole | null;
  abilities: Abilities;
  schema: SpaceSchema;
};

/** A space with what the principal may do in it; 404 for a space they may not read. */
export async function spaceContext(
  db: DbOrTx,
  principal: Principal,
  space: SpaceRow | string,
): Promise<SpaceContext> {
  const row = typeof space === "string" ? await getSpace(db, space) : space;
  if (!(await canReadSpace(db, principal.id, row.id))) throw notFound("No such space");
  const role = await spaceRoleOf(db, principal, row.id);
  return { space: row, role, abilities: abilitiesOf(principal, role, row), schema: schemaOf(row) };
}

const ABILITY_MESSAGES: Record<keyof Abilities, string> = {
  editLive: "Only editors of this space can change pages directly. Suggest the change as a change set.",
  review: "Only editors of this space can do this",
  manage: "Only owners of this space can do this",
  manageOwners: "Only admins can choose owners",
  propose: "You cannot suggest changes here",
  seeDrafts: "Only editors of this space see drafts",
  readOnly: "Only spaces from GitHub can do this",
};

/** Abilities that change pages, which a space from GitHub has for nobody. */
const PAGE_ABILITIES: (keyof Abilities)[] = ["editLive", "review", "propose"];

/** 403 unless the principal has this ability. Agents get a hint to use change sets. */
export function requireAbility(context: SpaceContext, ability: keyof Abilities) {
  if (context.abilities[ability]) return;
  if (isGitSpace(context.space) && PAGE_ABILITIES.includes(ability)) throw forbidden(READ_ONLY_MESSAGE);
  if (context.space.archivedAt && ability !== "manage" && ability !== "manageOwners") {
    throw forbidden("This space is archived; it can only be read");
  }
  throw forbidden(ABILITY_MESSAGES[ability]);
}
