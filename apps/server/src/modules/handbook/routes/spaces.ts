import { Hono } from "hono";
import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import {
  spaceAccessInputSchema,
  spaceCollectionInputSchema,
  spaceCreateSchema,
  spaceListQuerySchema,
  spaceMemberPutSchema,
  spaceUpdateSchema,
} from "@hub/shared/api/handbook/spaces";
import { gitSettingsSchema } from "@hub/shared/api/handbook/git";
import { getDb } from "../../../db/client";
import { users } from "../../../db/schema";
import { pages } from "../schema";
import type { AppEnv } from "../../../http/env";
import { forbidden } from "../../../http/errors";
import {
  idParam,
  jsonBody,
  queryOf,
  requireFreshVerification,
  requireSuperadmin,
  requireUser,
} from "../../../http/middleware";
import { adminPrincipalOf, principalOf, type Principal } from "../principal";
import { spaceContext } from "../spaces/access";
import { spaceVisibility } from "../spaces/visibility";
import {
  adminContext,
  adminSpaces,
  createSpace,
  listMembers,
  listSpaces,
  putMember,
  removeMember,
  setArchived,
  setSpaceAccess,
  setSpaceCollection,
  spaceView,
  updateSpace,
} from "../spaces/service";
import { activeTeams } from "../teams";
import { actorOf, iso, pageSummary, pageSummaryColumns } from "../pages/views";
import { exportSpace } from "../export";
import { gitSourceView, putGitSettings, requestGitSync } from "../git/source";

const router = new Hono<AppEnv>();

/** One space of the admins' list. */
async function adminSpace(id: string) {
  return (await adminSpaces(getDb())).find((space) => space.id === id)!;
}

/** A space whose owners and editors change: admins manage every space, owners theirs. */
async function membersContext(principal: Principal, slug: string) {
  return principal.isAdmin && !principal.agent
    ? adminContext(getDb(), principal, slug)
    : spaceContext(getDb(), principal, slug);
}

/** Every space with its access and owners, and the teams to choose from (admins). */
router.get("/admin/spaces", async (c) => {
  adminPrincipalOf(c);
  const [items, teams] = await Promise.all([adminSpaces(getDb()), activeTeams(getDb())]);
  return c.json({ items, teams });
});

router.get("/spaces", async (c) => {
  const principal = principalOf(c);
  const query = queryOf(c, spaceListQuerySchema);
  return c.json({ items: await listSpaces(getDb(), principal, query.archived) });
});

router.post("/spaces", async (c) => {
  const actor = adminPrincipalOf(c);
  const input = await jsonBody(c, spaceCreateSchema);
  if (input.git) requireSuperadmin(c);
  const space = await createSpace(getDb(), actor, input);
  return c.json(await adminSpace(space.id), 201);
});

router.get("/spaces/:space", async (c) => {
  const principal = principalOf(c);
  const context = await spaceContext(getDb(), principal, c.req.param("space"));
  return c.json(await spaceView(getDb(), principal, context));
});

router.patch("/spaces/:space", async (c) => {
  const actor = principalOf(c);
  const context = await spaceContext(getDb(), actor, c.req.param("space"));
  const input = await jsonBody(c, spaceUpdateSchema);
  const space = await updateSpace(getDb(), actor, context, input);
  return c.json(await spaceView(getDb(), actor, await spaceContext(getDb(), actor, space)));
});

for (const [action, archived] of [
  ["archive", true],
  ["unarchive", false],
] as const) {
  router.post(`/spaces/:space/${action}`, async (c) => {
    const actor = adminPrincipalOf(c);
    const { space } = await adminContext(getDb(), actor, c.req.param("space"));
    await setArchived(getDb(), actor, space, archived);
    return c.json(await adminSpace(space.id));
  });
}

/** Who reads the space: every member, or chosen teams (admins). */
router.put("/spaces/:space/access", async (c) => {
  const actor = adminPrincipalOf(c);
  const { space } = await adminContext(getDb(), actor, c.req.param("space"));
  await setSpaceAccess(getDb(), actor, space, await jsonBody(c, spaceAccessInputSchema));
  return c.json(await adminSpace(space.id));
});

/** The space's name for bots: its pages' collection in the shared index (admins). */
router.put("/spaces/:space/collection", async (c) => {
  const actor = adminPrincipalOf(c);
  const { space } = await adminContext(getDb(), actor, c.req.param("space"));
  await setSpaceCollection(getDb(), actor, space, await jsonBody(c, spaceCollectionInputSchema));
  return c.json(await adminSpace(space.id));
});

/** Where a space from GitHub comes from: the repository, a directory and the filters (superadmins). */
router.put("/spaces/:space/git", async (c) => {
  requireSuperadmin(c);
  const actor = adminPrincipalOf(c);
  const context = await adminContext(getDb(), actor, c.req.param("space"));
  await putGitSettings(getDb(), actor, context, await jsonBody(c, gitSettingsSchema));
  return c.json(await adminSpace(context.space.id));
});

/** Syncs a space from GitHub within a minute (its owners and admins). */
router.post("/spaces/:space/git/sync", async (c) => {
  const context = await membersContext(principalOf(c), c.req.param("space"));
  return c.json(gitSourceView(await requestGitSync(getDb(), context), true), 202);
});

router.get("/spaces/:space/members", async (c) => {
  const context = await membersContext(principalOf(c), c.req.param("space"));
  return c.json({ items: await listMembers(getDb(), context.space.id) });
});

router.put("/spaces/:space/members/:userId", async (c) => {
  requireFreshVerification(requireUser(c));
  const actor = principalOf(c);
  const context = await membersContext(actor, c.req.param("space"));
  const input = await jsonBody(c, spaceMemberPutSchema);
  await putMember(getDb(), actor, context, idParam(c, "userId"), input);
  return c.json({ items: await listMembers(getDb(), context.space.id) });
});

router.delete("/spaces/:space/members/:userId", async (c) => {
  requireFreshVerification(requireUser(c));
  const actor = principalOf(c);
  const context = await membersContext(actor, c.req.param("space"));
  await removeMember(getDb(), actor, context, idParam(c, "userId"));
  return c.json({ items: await listMembers(getDb(), context.space.id) });
});

router.get("/spaces/:space/tree", async (c) => {
  const principal = principalOf(c);
  const context = await spaceContext(getDb(), principal, c.req.param("space"));
  const { space } = context;
  const rows = await getDb()
    .select(pageSummaryColumns)
    .from(pages)
    .where(and(eq(pages.spaceId, space.id), spaceVisibility(context).livePages()))
    .orderBy(asc(pages.position), asc(pages.title));
  return c.json({ items: rows.map((row) => pageSummary(row, space.slug)) });
});

router.get("/spaces/:space/trash", async (c) => {
  const principal = principalOf(c);
  const context = await spaceContext(getDb(), principal, c.req.param("space"));
  if (!spaceVisibility(context).seesTrash(context.space.id)) {
    throw forbidden("Only editors of this space see its trash");
  }
  const rows = await getDb()
    .select({
      page: pageSummaryColumns,
      deletedAt: pages.deletedAt,
      deletedBy: { id: users.id, name: users.name, email: users.email },
    })
    .from(pages)
    .leftJoin(users, eq(users.id, pages.deletedById))
    .where(and(eq(pages.spaceId, context.space.id), isNotNull(pages.deletedAt)))
    .orderBy(desc(pages.deletedAt));
  return c.json({
    items: rows.map((row) => ({
      ...pageSummary(row.page, context.space.slug),
      deletedAt: iso(row.deletedAt!),
      deletedBy: actorOf(row.deletedBy),
    })),
  });
});

router.get("/spaces/:space/export", async (c) => {
  const principal = principalOf(c);
  const context = await spaceContext(getDb(), principal, c.req.param("space"));
  const zip = await exportSpace(getDb(), context);
  c.header("content-type", "application/zip");
  c.header("content-disposition", `attachment; filename="${context.space.slug}.zip"`);
  c.header("cache-control", "private, no-store");
  return c.body(zip);
});

export default router;
