import { and, asc, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type {
  AdminSpace,
  Space,
  SpaceAccessInput,
  SpaceCollectionInput,
  SpaceCreate,
  SpaceMember,
  SpaceMemberPut,
  SpaceSummary,
  SpaceTeam,
  SpaceUpdate,
} from "@hub/shared/api/handbook/spaces";
import { parsePageFile, spaceSchemaProblems, type SpaceSchema } from "@hub/shared/handbook/page";
import { SPACE_TEMPLATES, starterPageFiles, templateSchema } from "@hub/shared/handbook/space-templates";
import {
  spaceAccessSchema,
  spaceAbilities,
  spaceRoleSchema,
  spaceSourceSchema,
  type SpaceRole,
} from "@hub/shared/handbook/roles";
import type { Db, DbOrTx } from "../../../db/client";
import { teams, users } from "../../../db/schema";
import { changeSets, pages, spaceMembers, spaces, spaceTeams } from "../schema";
import { noteSpace } from "../knowledge";
import type { Principal } from "../principal";
import { audit } from "../../../core/audit";
import { conflict, forbidden, notFound, validationError } from "../../../http/errors";
import { markFilesUsed } from "../files";
import { authorOf, createLivePage } from "../pages/core";
import { createGitSource, describeSettings, gitSourcesOf, gitSourceView } from "../git/source";
import {
  abilitiesOf,
  isGitSpace,
  readableSpace,
  requireAbility,
  roleFrom,
  schemaOf,
  type SpaceContext,
  type SpaceRow,
} from "./access";
import { spaceVisibility, visibilityOf, type Visibility } from "./visibility";

const iso = (value: Date) => value.toISOString();

/** The columns of `pages p` for the visibility conditions. */
// The subqueries below write "handbook_spaces" out: Drizzle leaves column names
// unqualified in single-table selects, and inside them "id" would mean p.id.
const pageAlias = {
  spaceId: sql`p.space_id`,
  status: sql`p.status`,
  deletedAt: sql`p.deleted_at`,
  path: sql`p.path`,
};

/** The latest change of a space as the viewer sees it: itself, or a page it may see (live or in the trash). */
function lastChange(visibility: Visibility) {
  // greatest() skips the nulls of spaces without such pages.
  return sql<Date>`greatest("handbook_spaces"."updated_at",
    (select max(p.updated_at) from handbook_pages p where p.space_id = "handbook_spaces"."id" and ${visibility.livePages(pageAlias)}),
    (select max(p.updated_at) from handbook_pages p where p.space_id = "handbook_spaces"."id" and ${visibility.trashedPages(pageAlias)}))`;
}

/** The live pages of a space the viewer may see. */
function livePageCount(visibility: Visibility) {
  return sql<number>`(select count(*) from handbook_pages p where p.space_id = "handbook_spaces"."id" and ${visibility.livePages(pageAlias)})::int`;
}

/** The active teams of each space, by space. */
async function teamsBySpace(db: DbOrTx, spaceIds: string[]): Promise<Map<string, SpaceTeam[]>> {
  const result = new Map<string, SpaceTeam[]>();
  if (spaceIds.length === 0) return result;
  const rows = await db
    .select({ spaceId: spaceTeams.spaceId, id: teams.id, name: teams.name })
    .from(spaceTeams)
    .innerJoin(teams, and(eq(teams.id, spaceTeams.teamId), eq(teams.isActive, true)))
    .where(inArray(spaceTeams.spaceId, spaceIds))
    .orderBy(asc(teams.name));
  for (const row of rows) {
    const list = result.get(row.spaceId) ?? [];
    list.push({ id: row.id, name: row.name });
    result.set(row.spaceId, list);
  }
  return result;
}

const accessOf = (space: SpaceRow) => spaceAccessSchema.safeParse(space.access).data ?? "teams";
const sourceOf = (space: SpaceRow) => spaceSourceSchema.safeParse(space.source).data ?? "pages";

export async function listSpaces(
  db: DbOrTx,
  principal: Principal,
  archived: "include" | "only" | "exclude",
): Promise<SpaceSummary[]> {
  const isAdmin = principal.isAdmin && !principal.agent;
  const filter =
    !isAdmin || archived === "exclude"
      ? isNull(spaces.archivedAt)
      : archived === "only"
        ? isNotNull(spaces.archivedAt)
        : sql`true`;
  const visibility = await visibilityOf(db, principal);
  const rows = await db
    .select({ space: spaces, pageCount: livePageCount(visibility), updatedAt: lastChange(visibility) })
    .from(spaces)
    .where(and(filter, readableSpace(principal.id)))
    .orderBy(asc(spaces.name));
  const roles = await membershipRoles(db, principal);
  const spaceTeamList = await teamsBySpace(
    db,
    rows.map((row) => row.space.id),
  );
  return rows.map((row) => ({
    id: row.space.id,
    slug: row.space.slug,
    name: row.space.name,
    description: row.space.description,
    archived: row.space.archivedAt !== null,
    source: sourceOf(row.space),
    access: accessOf(row.space),
    teams: spaceTeamList.get(row.space.id) ?? [],
    pageCount: row.pageCount,
    myRole: roles.get(row.space.id) ?? null,
    updatedAt: iso(new Date(row.updatedAt)),
  }));
}

async function membershipRoles(db: DbOrTx, principal: Principal) {
  const roles = new Map<string, SpaceRole>();
  const rows = await db.select().from(spaceMembers).where(eq(spaceMembers.userId, principal.id));
  for (const row of rows) {
    const role = spaceRoleSchema.safeParse(row.role);
    if (role.success) roles.set(row.spaceId, role.data);
  }
  return roles;
}

export async function spaceView(db: DbOrTx, principal: Principal, context: SpaceContext): Promise<Space> {
  const { space } = context;
  const visibility = spaceVisibility(context);
  const [counts] = await db
    .select({ pageCount: livePageCount(visibility), updatedAt: lastChange(visibility) })
    .from(spaces)
    .where(eq(spaces.id, space.id));
  const [open] = await db
    .select({ value: count() })
    .from(changeSets)
    .where(
      and(
        eq(changeSets.spaceId, space.id),
        inArray(changeSets.status, ["open", "in_review"]),
        visibility.changeSets(),
      ),
    );
  const spaceTeamList = await teamsBySpace(db, [space.id]);
  const abilities = abilitiesOf(principal, context.role, space);
  const git = isGitSpace(space) ? (await gitSourcesOf(db, [space.id])).get(space.id) : undefined;
  return {
    id: space.id,
    slug: space.slug,
    name: space.name,
    description: space.description,
    archived: space.archivedAt !== null,
    source: sourceOf(space),
    access: accessOf(space),
    teams: spaceTeamList.get(space.id) ?? [],
    pageCount: counts?.pageCount ?? 0,
    myRole: context.role,
    updatedAt: iso(new Date(counts?.updatedAt ?? space.updatedAt)),
    properties: space.properties,
    pageTypes: space.pageTypes,
    abilities,
    openChangeSets: open?.value ?? 0,
    createdAt: iso(space.createdAt),
    git: git ? gitSourceView(git, abilities.manage) : null,
  };
}

/** Gives a space exactly these teams (active ones); their names, for the audit log. */
async function putTeams(tx: DbOrTx, spaceId: string, teamIds: readonly string[]): Promise<string[]> {
  const wanted = [...new Set(teamIds)];
  const found =
    wanted.length === 0
      ? []
      : await tx
          .select({ id: teams.id, name: teams.name })
          .from(teams)
          .where(and(inArray(teams.id, wanted), eq(teams.isActive, true)))
          .orderBy(asc(teams.name));
  if (found.length !== wanted.length) throw validationError({ teamIds: "Choose teams from the list" });
  await tx.delete(spaceTeams).where(eq(spaceTeams.spaceId, spaceId));
  if (found.length > 0) {
    await tx.insert(spaceTeams).values(found.map((team) => ({ spaceId, teamId: team.id })));
  }
  return found.map((team) => team.name);
}

/** People with access to the Hub, by ID; a validation error for anyone else. */
async function peopleWithAccess(tx: DbOrTx, ids: readonly string[], field: string) {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return [];
  const found = await tx
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(inArray(users.id, wanted), isNotNull(users.role)));
  if (found.length !== wanted.length) throw validationError({ [field]: "Choose people from the list" });
  return found;
}

const personName = (person: { name: string; email: string }) => person.name.trim() || person.email;

/** Who reads a space, for the audit log. */
const accessSummary = (access: SpaceAccessInput["access"], teamNames: string[]) =>
  access === "everyone" ? "every member" : `the teams ${teamNames.map((name) => `“${name}”`).join(", ")}`;

/**
 * Creates a space (admins) with its template's properties, page types and
 * starter pages, for everyone or chosen teams, with its owners. A space
 * from GitHub has no template: its pages come from the repository with the
 * first sync.
 */
export async function createSpace(db: Db, actor: Principal, input: SpaceCreate): Promise<SpaceRow> {
  const [existing] = await db.select({ id: spaces.id }).from(spaces).where(eq(spaces.slug, input.slug));
  if (existing) throw conflict(`A space with the URL name “${input.slug}” exists already`, "slug_taken");
  const schema: SpaceSchema = input.git ? { properties: [], pageTypes: [] } : templateSchema(input.template);
  return db.transaction(async (tx) => {
    const [space] = await tx
      .insert(spaces)
      .values({
        slug: input.slug,
        name: input.name,
        description: input.description,
        access: input.access,
        source: input.git ? "git" : "pages",
        ...schema,
      })
      .returning();
    if (input.git) await createGitSource(tx, space!.id, input.git);
    const teamNames = await putTeams(tx, space!.id, input.access === "teams" ? input.teamIds : []);
    const owners = await peopleWithAccess(tx, input.ownerIds, "ownerIds");
    if (owners.length > 0) {
      await tx
        .insert(spaceMembers)
        .values(owners.map((owner) => ({ spaceId: space!.id, userId: owner.id, role: "owner" })));
    }
    await markFilesUsed(tx, [input.description]);
    await audit(tx, actor, {
      action: "space.created",
      entityType: "space",
      entityId: space!.id,
      summary: `Created the space ${input.name} (${input.slug}) ${input.git ? `from GitHub (${describeSettings(input.git)})` : `from the ${SPACE_TEMPLATES[input.template].label} template`}, for ${accessSummary(input.access, teamNames)}${owners.length > 0 ? `, owned by ${owners.map(personName).join(", ")}` : ""}`,
    });
    if (input.git) return space!;
    for (const starter of starterPageFiles(input.template)) {
      await createLivePage(tx, {
        space: space!,
        parentPath: null,
        slug: starter.slug,
        markdown: starter.markdown,
        author: authorOf(actor, "web"),
      });
    }
    return space!;
  });
}

/**
 * Live pages that do not fit a schema: the titles of those the viewer sees
 * (at most 10), and whether others (drafts they may not see) do not fit.
 */
async function pagesNotFitting(db: DbOrTx, spaceId: string, schema: SpaceSchema, viewer: Visibility) {
  const rows = await db
    .select({ title: pages.title, markdown: pages.markdown, visible: sql<boolean>`(${viewer.livePages()})` })
    .from(pages)
    .where(and(eq(pages.spaceId, spaceId), isNull(pages.deletedAt)))
    .orderBy(asc(pages.path));
  const titles: string[] = [];
  let hidden = false;
  for (const row of rows) {
    if (parsePageFile(row.markdown, schema).ok) continue;
    if (!row.visible) hidden = true;
    else if (titles.length < 10) titles.push(row.title);
  }
  return { titles, hidden };
}

export async function updateSpace(db: Db, actor: Principal, context: SpaceContext, input: SpaceUpdate) {
  requireAbility(context, "manage");
  if (isGitSpace(context.space) && (input.properties !== undefined || input.pageTypes !== undefined)) {
    const message = "Spaces from GitHub have no properties or page types of their own";
    throw validationError({ properties: message }, message);
  }
  return db.transaction(async (tx) => {
    // Locked: page writes check files against the space under a shared lock
    // (pages/core.ts), so none is half done while the live pages are checked.
    const [space] = await tx.select().from(spaces).where(eq(spaces.id, context.space.id)).for("update");
    if (!space) throw notFound("No such space");
    const schema: SpaceSchema = {
      properties: input.properties ?? space.properties,
      pageTypes: input.pageTypes ?? space.pageTypes,
    };
    const problems = spaceSchemaProblems(schema);
    if (Object.keys(problems).length > 0) throw validationError(problems);
    if (input.properties !== undefined || input.pageTypes !== undefined) {
      const failing = await pagesNotFitting(tx, space.id, schema, spaceVisibility(context));
      if (failing.titles.length > 0 || failing.hidden) {
        const named = [...failing.titles, ...(failing.hidden ? ["pages only the space's editors see"] : [])];
        const message = `These pages do not fit the new properties or page types: ${named.join(", ")}. Change them first.`;
        throw validationError({ properties: message }, message);
      }
    }
    const [updated] = await tx
      .update(spaces)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.properties !== undefined ? { properties: input.properties } : {}),
        ...(input.pageTypes !== undefined ? { pageTypes: input.pageTypes } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(spaces.id, space.id))
      .returning();
    await markFilesUsed(tx, [
      input.description,
      ...(input.pageTypes ?? []).map((pageType) => pageType.template),
    ]);
    // The space's name is part of each page in search.
    if (input.name !== undefined && input.name !== space.name) await noteSpace(tx, space.id);
    const changed = Object.keys(input).filter((key) => input[key as keyof SpaceUpdate] !== undefined);
    await audit(tx, actor, {
      action: "space.updated",
      entityType: "space",
      entityId: space.id,
      summary: `Changed ${changed.join(", ") || "nothing"} of the space ${space.name}`,
    });
    return updated!;
  });
}

export async function setArchived(db: Db, actor: Principal, space: SpaceRow, archived: boolean) {
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(spaces)
      .set({ archivedAt: archived ? sql`now()` : null, updatedAt: sql`now()` })
      .where(eq(spaces.id, space.id))
      .returning();
    await audit(tx, actor, {
      action: archived ? "space.archived" : "space.unarchived",
      entityType: "space",
      entityId: space.id,
      summary: `${archived ? "Archived" : "Restored"} the space ${space.name}`,
    });
    return updated!;
  });
}

/** Sets who reads a space (admins): every member, or chosen teams. */
export async function setSpaceAccess(db: Db, actor: Principal, space: SpaceRow, input: SpaceAccessInput) {
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(spaces)
      .set({ access: input.access, updatedAt: sql`now()` })
      .where(eq(spaces.id, space.id))
      .returning();
    const teamNames = await putTeams(tx, space.id, input.access === "teams" ? input.teamIds : []);
    await noteSpace(tx, space.id, { narrowsAccess: true });
    await audit(tx, actor, {
      action: "space.access_changed",
      entityType: "space",
      entityId: space.id,
      summary: `Made the space ${space.name} readable by ${accessSummary(input.access, teamNames)}`,
    });
    return updated!;
  });
}

/**
 * Sets or removes a space's name for bots (admins): its pages join that
 * collection of the shared index within a minute.
 */
export async function setSpaceCollection(
  db: Db,
  actor: Principal,
  space: SpaceRow,
  input: SpaceCollectionInput,
) {
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select({ collection: spaces.collection })
      .from(spaces)
      .where(eq(spaces.id, space.id))
      .for("update");
    if (!before) throw notFound("No such space");
    if (before.collection === input.collection) return;
    await tx
      .update(spaces)
      .set({ collection: input.collection, updatedAt: sql`now()` })
      .where(eq(spaces.id, space.id));
    await noteSpace(tx, space.id);
    await audit(tx, actor, {
      action: "space.collection_changed",
      entityType: "space",
      entityId: space.id,
      summary:
        input.collection === null
          ? `Removed the name for bots of the space ${space.name}`
          : `Named the space ${space.name} “${input.collection}” for bots`,
    });
  });
}

/** Every space with its access and owners, for admins (also spaces they may not read). */
export async function adminSpaces(db: DbOrTx): Promise<AdminSpace[]> {
  const rows = await db.select().from(spaces).orderBy(asc(spaces.name));
  const spaceTeamList = await teamsBySpace(
    db,
    rows.map((row) => row.id),
  );
  const git = await gitSourcesOf(
    db,
    rows.filter(isGitSpace).map((row) => row.id),
  );
  const owners = await db
    .select({ spaceId: spaceMembers.spaceId, id: users.id, name: users.name, email: users.email })
    .from(spaceMembers)
    .innerJoin(users, eq(users.id, spaceMembers.userId))
    .where(eq(spaceMembers.role, "owner"))
    .orderBy(asc(users.name));
  return rows.map((space) => ({
    id: space.id,
    slug: space.slug,
    name: space.name,
    description: space.description,
    archived: space.archivedAt !== null,
    source: sourceOf(space),
    access: accessOf(space),
    teams: spaceTeamList.get(space.id) ?? [],
    collection: space.collection,
    owners: owners
      .filter((owner) => owner.spaceId === space.id)
      .map((owner) => ({ id: owner.id, name: personName(owner) })),
    updatedAt: iso(space.updatedAt),
    git: git.has(space.id) ? gitSourceView(git.get(space.id)!, true) : null,
  }));
}

/**
 * A space for an admin's changes to it (access, owners, archive), also one
 * they may not read: they manage it, their content rights come from their
 * own role in it.
 */
export async function adminContext(db: DbOrTx, actor: Principal, slug: string): Promise<SpaceContext> {
  if (!actor.isAdmin || actor.agent) throw forbidden("Only admins can do this");
  const [space] = await db.select().from(spaces).where(eq(spaces.slug, slug));
  if (!space) throw notFound("No such space");
  const [member] = await db
    .select({ role: spaceMembers.role })
    .from(spaceMembers)
    .where(and(eq(spaceMembers.spaceId, space.id), eq(spaceMembers.userId, actor.id)));
  const role = roleFrom(member?.role);
  return {
    space,
    role,
    abilities: spaceAbilities({
      isAdmin: true,
      role,
      agent: false,
      archived: space.archivedAt !== null,
      readOnly: isGitSpace(space),
    }),
    schema: schemaOf(space),
  };
}

export async function listMembers(db: DbOrTx, spaceId: string): Promise<SpaceMember[]> {
  const rows = await db
    .select({ member: spaceMembers, user: users })
    .from(spaceMembers)
    .innerJoin(users, eq(users.id, spaceMembers.userId))
    .where(eq(spaceMembers.spaceId, spaceId))
    .orderBy(asc(spaceMembers.role), asc(users.email));
  return rows.flatMap((row) => {
    const role = spaceRoleSchema.safeParse(row.member.role);
    if (!role.success) return [];
    return [
      {
        userId: row.user.id,
        email: row.user.email,
        name: row.user.name || row.user.email,
        role: role.data,
      },
    ];
  });
}

/**
 * Adds a person with access to the Hub or changes their role. Owners choose
 * editors; only admins add, change or remove owners.
 */
export async function putMember(
  db: Db,
  actor: Principal,
  context: SpaceContext,
  userId: string,
  input: SpaceMemberPut,
) {
  requireAbility(context, "manage");
  const { space } = context;
  return db.transaction(async (tx) => {
    const [user] = await peopleWithAccess(tx, [userId], "userId");
    const [current] = await tx
      .select()
      .from(spaceMembers)
      .where(and(eq(spaceMembers.spaceId, space.id), eq(spaceMembers.userId, user!.id)));
    if ((input.role === "owner" || current?.role === "owner") && !context.abilities.manageOwners) {
      throw forbidden("Only admins can choose owners");
    }
    await tx
      .insert(spaceMembers)
      .values({ spaceId: space.id, userId: user!.id, role: input.role })
      .onConflictDoUpdate({ target: [spaceMembers.spaceId, spaceMembers.userId], set: { role: input.role } });
    // Owners and editors read the space and its drafts.
    await noteSpace(tx, space.id);
    await audit(tx, actor, {
      action: "space.member_set",
      entityType: "space",
      entityId: space.id,
      summary: `Made ${personName(user!)} ${input.role} of the space ${space.name}`,
    });
  });
}

export async function removeMember(db: Db, actor: Principal, context: SpaceContext, userId: string) {
  requireAbility(context, "manage");
  const { space } = context;
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ member: spaceMembers, name: users.name, email: users.email })
      .from(spaceMembers)
      .innerJoin(users, eq(users.id, spaceMembers.userId))
      .where(and(eq(spaceMembers.spaceId, space.id), eq(spaceMembers.userId, userId)));
    if (!current) throw notFound("This person is not an owner or editor of the space");
    if (current.member.role === "owner" && !context.abilities.manageOwners) {
      throw forbidden("Only admins can choose owners");
    }
    await tx
      .delete(spaceMembers)
      .where(and(eq(spaceMembers.spaceId, space.id), eq(spaceMembers.userId, userId)));
    await noteSpace(tx, space.id, { narrowsAccess: true });
    await audit(tx, actor, {
      action: "space.member_removed",
      entityType: "space",
      entityId: space.id,
      summary: `Removed ${personName(current)} from the space ${space.name}`,
    });
  });
}
