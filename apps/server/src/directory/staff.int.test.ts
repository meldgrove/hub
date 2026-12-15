import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import {
  accounts,
  auditLog,
  credentials,
  oauthClients,
  oauthGrants,
  sessions,
  settings,
  teams,
  users,
  userTeams,
} from "../db/schema";
import { spaces, spaceMembers, spaceTeams } from "../modules/handbook/schema";
import { connections, connectionRequests } from "../modules/connections/schema";
import { resetConfigForTests } from "../config";
import { roleSchema } from "@hub/shared/roles";
import { createUser, resetDatabase, request } from "../test/helpers";
import { switchAccess, switchIdentity } from "../switch-access";
import { refreshPilot } from "./pilot";
import { configuredAuthority, currentMember, prepareDirectory, PILOT_ROSTER } from "./access";
import { mappingTemplate, staffOperation } from "./commands";
import { teamsOf } from "./teams";
import { createDirectory } from "./index";

vi.mock("../auth/resolve", () => import("../test/resolve-mock"));

const original = { ...process.env };
beforeEach(async () => {
  process.env.DIRECTORY = "local";
  resetConfigForTests();
  await resetDatabase();
});
afterEach(() => {
  vi.unstubAllGlobals();
  process.env = { ...original };
  resetConfigForTests();
});

function login(id: string, subject: string) {
  const { issuer: iss, client: aud } = configuredAuthority();
  const claims = { iss, aud, sub: subject, groups: ["hub-admins", "/teams/Finance"] };
  return createDirectory().admit(id, {
    idToken: "header." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".signature",
  });
}

async function grantFixture(userId: string) {
  const db = getDb();
  const [client] = await db
    .insert(oauthClients)
    .values({
      clientId: crypto.randomUUID(),
      registration: "dynamic",
      name: "Assistant",
      redirectUris: ["https://client.example.org"],
    })
    .returning();
  const [grant] = await db
    .insert(oauthGrants)
    .values({ clientId: client!.id, userId, redirectUri: "https://client.example.org", crmBinding: "bound" })
    .returning();
  await db.insert(credentials).values(
    ["oauth_access", "oauth_refresh", "service"].map((kind) => ({
      kind,
      grantId: kind === "service" ? null : grant!.id,
      userId: kind === "service" ? null : userId,
      tokenHash: crypto.randomUUID(),
      prefix: "test",
      name: "fixture",
    })),
  );
  await db
    .insert(sessions)
    .values({ userId, token: crypto.randomUUID(), expiresAt: new Date(Date.now() + 300000) });
  await db.insert(connectionRequests).values({
    userId,
    state: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + 300000),
    provider: "crm",
  });
  await db.insert(connections).values(
    ["crm", "google"].map((provider) => ({
      userId,
      provider,
      accountId: "account",
      accountName: "fixture",
      accessToken: "fixture",
    })),
  );
}

async function ended() {
  const db = getDb();
  expect(await db.select().from(sessions)).toEqual([]);
  expect(await db.select().from(connectionRequests)).toEqual([]);
  expect(await db.select({ provider: connections.provider }).from(connections)).toEqual([
    { provider: "google" },
  ]);
  expect(await db.select().from(oauthGrants)).toMatchObject([
    { revokedAt: expect.any(Date), crmBinding: null },
  ]);
  const all = await db.select().from(credentials);
  expect(all.filter((row) => row.revokedAt === null).map((row) => row.kind)).toEqual(["service"]);
}

it("requires an explicit local assignment and a new sign-in, then ends every personal grant on removal", async () => {
  const db = getDb();
  const root = await createUser(null, { email: "root@example.org" });
  expect(await login(root.id, "root-sub")).toBeNull();
  const admin = { target: configuredAuthority(), id: root.id, subject: "root-sub", reviewed: true };
  await expect(staffOperation("admin", { ...admin, subject: "other" })).rejects.toThrow();
  const dry = await staffOperation("admin", admin);
  expect(await currentMember(db, root.id)).toBeNull();
  await staffOperation("admin", admin, dry.checksum);
  expect(await currentMember(db, root.id)).toBeNull();
  expect(await login(root.id, "root-sub")).toBe("admin");
  const user = await createUser(null);
  expect(await login(user.id, "test-sub")).toBeNull();
  const ordinary = await createUser("member");
  const assign = (userId: string, role: string | null, groups: string[], subject = "test-sub") =>
    request("PUT", "/api/v1/users/" + user.id + "/access", {
      userId,
      body: { subject, role, teams: groups },
    });
  expect((await assign(ordinary.id, "admin", [])).status).toBe(403);
  expect((await assign(root.id, "member", [], "wrong-sub")).status).toBe(409);
  expect((await assign(root.id, null, ["Finance"])).status).toBe(422);
  expect((await assign(root.id, "member", ["Operations", "operations"])).status).toBe(422);
  expect((await assign(root.id, "member", ["Operations"])).status).toBe(200);
  expect(await login(user.id, "test-sub")).toBe("member");
  expect((await teamsOf(db, [user.id])).get(user.id)).toMatchObject([{ name: "Operations" }]);
  await grantFixture(user.id);
  expect((await assign(root.id, null, [])).status).toBe(200);
  expect(await login(user.id, "test-sub")).toBeNull();
  expect((await teamsOf(db, [user.id])).size).toBe(0);
  await ended();
  const events = await db.select().from(auditLog);
  expect(
    events.filter((event) => event.action === "staff.assigned").map((event) => event.actorUserId),
  ).toEqual([root.id, root.id]);
  expect(JSON.stringify(events)).not.toContain("test-sub");
});

it("reserves superadmin assignments and integration access for explicit superadmins", async () => {
  const ordinary = await createUser("admin");
  const owner = await createUser("admin");
  const member = await createUser("member");
  const assignment = (userId: string, target: typeof member, role: string | null) =>
    request("PUT", "/api/v1/users/" + target.id + "/access", {
      userId,
      body: { subject: target.directoryId, role, teams: [] },
    });
  const review = { target: configuredAuthority(), id: owner.id, subject: owner.directoryId, reviewed: true };
  const dry = await staffOperation("superadmin", review);
  await staffOperation("superadmin", review, dry.checksum);
  expect(await switchIdentity(owner.id)).toBeNull();
  expect(await switchAccess({ issuer: review.target.issuer, subject: review.subject! })).toBe("user");
  expect(await login(owner.id, owner.directoryId!)).toBe("superadmin");
  expect((await assignment(ordinary.id, member, "superadmin")).status).toBe(403);
  expect((await assignment(ordinary.id, owner, "admin")).status).toBe(403);
  expect((await assignment(owner.id, member, "superadmin")).status).toBe(200);
  expect((await request("GET", "/api/v1/users", { userId: owner.id })).status).toBe(200);
  expect((await request("GET", "/api/v1/directory", { userId: ordinary.id })).status).toBe(200);
  for (const [method, path] of [
    ["POST", "directory/sync"],
    ["POST", "directory/check"],
    ["GET", "audit"],
    ["GET", "ai"],
    ["PUT", "ai"],
    ["GET", "agents/activity"],
    ["POST", "agents/service-tokens"],
    ["GET", "connections/crm/policy"],
    ["PUT", "connections/crm/policy"],
  ] as const) {
    expect((await request(method, "/api/v1/" + path, { userId: ordinary.id })).status, path).toBe(403);
  }
  expect((await request("GET", "/api/v1/audit", { userId: owner.id })).status).toBe(200);
});

it("checks switcher access by current issuer, subject and assignment without requiring a session", async () => {
  const person = await createUser("superadmin");
  const identity = { issuer: configuredAuthority().issuer, subject: person.directoryId! };
  expect(await switchIdentity(person.id)).toEqual(identity);
  expect(await switchAccess(identity)).toBe("superadmin");
  expect(await switchAccess({ ...identity, subject: person.email })).toBeNull();
  expect(await switchAccess({ ...identity, issuer: "https://other.example.org" })).toBeNull();
  const update = (patch: Partial<typeof person>) =>
    getDb().update(users).set(patch).where(eq(users.id, person.id));
  await update({ role: "admin" });
  expect(await switchAccess(identity)).toBe("user");
  await update({ role: "superadmin", roleCheckedAt: new Date(0) });
  expect(await switchIdentity(person.id)).toBeNull();
  expect(await switchAccess(identity)).toBe("user");
  await update({ roleCheckedAt: new Date(), staffDisabled: true });
  expect(await switchIdentity(person.id)).toBeNull();
  expect(await switchAccess(identity)).toBeNull();
});

it("requires complete reviewed mappings and preserves ownership, teams, and disabled users through replacement and rollback", async () => {
  const db = getDb();
  const owner = await createUser("admin");
  const denied = await createUser(null);
  await login(denied.id, "disabled");
  const [team] = await db.insert(teams).values({ directoryId: "local:ops", name: "Ops" }).returning();
  await db.insert(userTeams).values({ teamId: team!.id, userId: owner.id });
  const [space] = await db
    .insert(spaces)
    .values({ slug: "private", name: "Private", access: "teams" })
    .returning();
  await db.insert(spaceMembers).values({ spaceId: space!.id, userId: owner.id, role: "owner" });
  await db.insert(spaceTeams).values({ spaceId: space!.id, teamId: team!.id });
  await grantFixture(owner.id);
  await db
    .insert(accounts)
    .values({ providerId: "oidc", accountId: owner.directoryId!, userId: owner.id, idToken: "old" });
  process.env.OIDC_ISSUER = "https://replacement.example.org";
  resetConfigForTests();
  await expect(prepareDirectory(db)).rejects.toThrow(/identity mapping/);
  expect(await currentMember(db, owner.id)).toBeNull();
  const draft = await mappingTemplate();
  const rejected = (input: unknown) => expect(staffOperation("map", input)).rejects.toThrow();
  await rejected(draft);
  const links = draft.people.map((item) => ({
    ...item,
    to: item.id === owner.id ? "new" : "still-disabled",
    reviewed: true,
  }));
  const plan = { ...draft, people: links, teams: draft.teams.map((item) => ({ ...item, reviewed: true })) };
  await rejected({ ...plan, people: links.slice(1) });
  await rejected({ ...plan, people: links.map((link) => ({ ...link, to: "same" })) });
  await rejected({ ...plan, people: links.map((link) => ({ ...link, from: "wrong" })) });
  const dry = await staffOperation("map", plan);
  await expect(staffOperation("map", plan, "wrong")).rejects.toThrow(/dry run/);
  expect((await db.select().from(sessions)).length).toBe(1);
  await staffOperation("map", plan, dry.checksum);
  await expect(staffOperation("map", plan, dry.checksum)).rejects.toThrow();
  await ended();
  await prepareDirectory(db);
  expect((await db.select().from(accounts)).every((row) => row.idToken === null)).toBe(true);
  expect(await login(owner.id, owner.directoryId!)).toBeNull();
  expect(await login(owner.id, "new")).toBe("admin");
  expect(await login(denied.id, "still-disabled")).toBeNull();
  expect((await db.select().from(users).where(eq(users.id, denied.id)))[0]?.staffDisabled).toBe(true);
  process.env.OIDC_ISSUER = original.OIDC_ISSUER;
  resetConfigForTests();
  const restore = await mappingTemplate();
  const rollback = {
    ...restore,
    people: links.map((item) => ({ ...item, from: item.to, to: item.from })),
    teams: plan.teams,
  };
  const rollbackDry = await staffOperation("map", rollback);
  await staffOperation("map", rollback, rollbackDry.checksum);
  expect(await login(owner.id, owner.directoryId!)).toBe("admin");
  expect((await teamsOf(db, [owner.id])).get(owner.id)).toEqual([{ id: team!.id, name: "Ops" }]);
  expect(await db.select().from(spaceMembers)).toMatchObject([{ userId: owner.id, role: "owner" }]);
  expect(await db.select().from(spaceTeams)).toMatchObject([{ teamId: team!.id }]);
  const review = { target: configuredAuthority(), id: denied.id, subject: "disabled", reviewed: true };
  await expect(staffOperation("admin", review)).rejects.toThrow(/enabled/);
  const enable = await staffOperation("enable", review);
  await staffOperation("enable", review, enable.checksum);
  expect(await login(denied.id, "disabled")).toBeNull();
  const recovery = await staffOperation("admin", review);
  await staffOperation("admin", review, recovery.checksum);
  expect(await login(denied.id, "disabled")).toBe("admin");
  const history = await db.select().from(auditLog).where(eq(auditLog.action, "staff.reviewed"));
  expect(history.map((event) => event.summary)).toContainEqual(expect.stringContaining("applied enable"));
});

it("refuses a silent upgrade, reused subjects and local grants in a group directory", async () => {
  const db = getDb();
  const user = await createUser("member");
  const other = await createUser("member");
  await db.delete(settings);
  await expect(prepareDirectory(db)).rejects.toThrow();
  process.env.DIRECTORY = "oidc";
  resetConfigForTests();
  const draft = await mappingTemplate();
  const mapping = { ...draft, people: draft.people.map((item) => ({ ...item, reviewed: true })) };
  const dry = await staffOperation("map", mapping);
  await staffOperation("map", mapping, dry.checksum);
  await expect(
    staffOperation("admin", {
      target: configuredAuthority(),
      id: user.id,
      subject: user.directoryId,
      reviewed: true,
    }),
  ).rejects.toThrow(/local/);
  const same = await mappingTemplate();
  await expect(
    staffOperation("map", {
      ...same,
      people: mapping.people.map((item) => ({
        ...item,
        to: item.id === user.id ? other.directoryId : user.directoryId,
      })),
    }),
  ).rejects.toThrow(/collides/);
  expect(roleSchema.parse(await login(user.id, user.directoryId!))).toBe("admin");
  const update = await request("PUT", "/api/v1/users/" + other.id + "/access", {
    userId: user.id,
    body: { role: "admin", teams: [], subject: other.directoryId },
  });
  expect(update.status).toBe(409);
});

it("clears grants and teams when Keycloak removes group membership, even after reactivation", async () => {
  process.env.DIRECTORY = "keycloak";
  resetConfigForTests();
  await resetDatabase();
  const person = await createUser("member");
  const db = getDb();
  const [team] = await db.insert(teams).values({ directoryId: "ops", name: "Ops" }).returning();
  await db.insert(userTeams).values({ teamId: team!.id, userId: person.id });
  await grantFixture(person.id);
  const external = { id: person.directoryId!, email: person.email };
  const memberships = new Map<string, typeof external>();
  const directory = createDirectory({
    keycloak: {
      async userGroups() {
        return [];
      },
      async membersOf(path) {
        return path === "/hub" ? memberships : new Map();
      },
      async subgroups() {
        return [];
      },
      async membersOfId() {
        return new Map();
      },
      async check() {},
    },
  });
  await directory.sync!.run();
  expect(await currentMember(db, person.id)).toBeNull();
  expect((await teamsOf(db, [person.id])).size).toBe(0);
  memberships.set(external.id, external);
  await directory.sync!.run();
  expect(await currentMember(db, person.id)).toMatchObject({ id: person.id, role: "member" });
  await ended();
});

it("limits pilot access independently of sign-in and catches a whole disable cycle between polls", async () => {
  const issuer = "https://login.localhost";
  Object.assign(process.env, {
    OIDC_ISSUER: issuer,
    IAM_ORIGIN: "https://iam.localhost",
    APP_URL: "https://hub.localhost",
    IAM_PILOT_TOKEN: "a".repeat(64),
  });
  resetConfigForTests();
  const db = getDb();
  await expect(prepareDirectory(db)).rejects.toThrow();
  await resetDatabase();
  const user = await createUser(null);
  const sub = "123";
  const read = vi.fn();
  vi.stubGlobal("fetch", read);
  expect(await login(user.id, sub)).toBeNull();
  const roster = { issuer, subjects: { [sub]: "7:0" } };
  read.mockResolvedValueOnce(Response.json(roster));
  await refreshPilot(db);
  expect(await login(user.id, sub)).toBeNull();
  const review = { target: configuredAuthority(), id: user.id, subject: sub, reviewed: true };
  const { checksum } = await staffOperation("admin", review);
  await staffOperation("admin", review, checksum);
  expect(await login(user.id, sub)).toBe("admin");
  await grantFixture(user.id);
  read.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(refreshPilot(db)).rejects.toThrow();
  expect(await currentMember(db, user.id)).not.toBeNull();
  await db
    .update(settings)
    .set({ updatedAt: sql`statement_timestamp() - interval '15 minutes'` })
    .where(eq(settings.key, PILOT_ROSTER));
  read.mockResolvedValueOnce(Response.json({ ...roster, issuer: "https://other.localhost" }));
  await expect(refreshPilot(db)).rejects.toThrow();
  expect(await currentMember(db, user.id)).toBeNull();
  expect(await login(user.id, sub)).toBeNull();
  read.mockResolvedValueOnce(Response.json({ issuer, subjects: { [sub]: "7:1" } }));
  await refreshPilot(db);
  await ended();
  expect(await login(user.id, sub)).toBeNull();
  delete process.env.IAM_PILOT_TOKEN;
  resetConfigForTests();
  await expect(prepareDirectory(db)).rejects.toThrow();
});
