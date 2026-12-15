import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, getPool } from "../db/client";
import { accounts, settings, teams, users } from "../db/schema";
import { logger } from "../logger";
import { switchAccess } from "../switch-access";
import { resetConfigForTests } from "../config";
import { createUser, request, resetDatabase } from "../test/helpers";
import { teamsOf } from "./teams";
import { createDirectory, type KeycloakClient, type KeycloakUser } from ".";

vi.mock("../auth/resolve", () => import("../test/resolve-mock"));

function idToken(claims: Record<string, unknown>) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "RS256" })}.${encode({ sub: "subject-1", iss: process.env.OIDC_ISSUER, aud: process.env.OIDC_CLIENT_ID, ...claims })}.signature`;
}

async function signedIn(email: string, claims: Record<string, unknown>, subject = "subject-1") {
  const user = await createUser(null, { email });
  await getDb()
    .insert(accounts)
    .values({ accountId: subject, providerId: "oidc", userId: user.id, idToken: idToken(claims) });
  return { ...user, tokens: { idToken: idToken({ ...claims, sub: subject }) } };
}

const roleOf = async (id: string) => (await getDb().select().from(users).where(eq(users.id, id)))[0]!;
const teamNames = async (id: string) =>
  ((await teamsOf(getDb(), [id])).get(id) ?? []).map((team) => team.name);

beforeEach(async () => {
  await resetDatabase();
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.DIRECTORY;
  delete process.env.OIDC_GROUPS_CLAIM;
  delete process.env.GROUP_ADMINS;
  delete process.env.GROUP_SUPERADMINS;
  delete process.env.GROUP_TEAMS;
  resetConfigForTests();
});

describe("roles and teams at sign-in from the groups claim (DIRECTORY=oidc)", () => {
  it("gives the highest role of the claimed groups, or none", async () => {
    const directory = createDirectory();
    const member = await signedIn("ada@example.org", { groups: ["/hub", "/hub-admins/it"] });
    expect(await directory.admit(member.id, member.tokens)).toBe("admin");
    expect(await roleOf(member.id)).toMatchObject({
      role: "admin",
      roleSource: "sign_in",
      directoryId: "subject-1",
    });

    const outsider = await signedIn("out@example.org", { groups: ["/marketing"] }, "subject-2");
    expect(await directory.admit(outsider.id, outsider.tokens)).toBeNull();
    expect((await roleOf(outsider.id)).role).toBeNull();
  });

  it("grants superadmin only through an explicitly configured group", async () => {
    const person = await signedIn("staff@example.org", { groups: ["/hub-admins", "/hub-superadmins"] });
    expect(await createDirectory().admit(person.id, person.tokens)).toBe("admin");
    process.env.GROUP_SUPERADMINS = "/hub-superadmins";
    resetConfigForTests();
    const directory = createDirectory();
    expect(await directory.admit(person.id, person.tokens)).toBe("superadmin");
    expect(await directory.admit(person.id, { idToken: idToken({ groups: ["/hub-admins"] }) })).toBe("admin");
  });

  it("hides Hub when a provider role is stale", async () => {
    const person = await signedIn("staff@example.org", { groups: ["/hub"] });
    expect(await createDirectory().admit(person.id, person.tokens)).toBe("member");
    const identity = { issuer: process.env.OIDC_ISSUER!, subject: "subject-1" };
    expect(await switchAccess(identity)).toBe("user");
    await getDb()
      .update(users)
      .set({ roleCheckedAt: new Date(0) })
      .where(eq(users.id, person.id));
    expect(await switchAccess(identity)).toBeNull();
  });

  it("sets the teams from the subgroups of the teams group", async () => {
    const directory = createDirectory();
    const user = await signedIn("ada@example.org", {
      groups: ["/hub", "/teams/Engineering/backend", "/teams/Operations", "/teams", "Finance"],
    });
    expect(await directory.admit(user.id, user.tokens)).toBe("member");
    expect(await teamNames(user.id)).toEqual(["Engineering", "Operations"]);

    // The next sign-in replaces the teams.
    const moved = { idToken: idToken({ groups: ["/hub", "/teams/Operations"] }) };
    expect(await directory.admit(user.id, moved)).toBe("member");
    expect(await teamNames(user.id)).toEqual(["Operations"]);
    expect(await getDb().select({ name: teams.name }).from(teams)).toHaveLength(2);
  });

  it("reads a nested claim", async () => {
    process.env.OIDC_GROUPS_CLAIM = "realm_access.roles";
    resetConfigForTests();
    const admin = await signedIn("admin@example.org", { realm_access: { roles: ["hub-admins"] } });
    expect(await createDirectory().admit(admin.id, admin.tokens)).toBe("admin");
  });

  it("uses UserInfo groups only for the signed-in subject", async () => {
    const user = await signedIn("ada@example.org", {});
    const tokens = { ...user.tokens, accessToken: "test-token" };
    const issuer = process.env.OIDC_ISSUER!;
    let subject = "subject-1";
    const fetchStub = vi.fn(async (url: string) => {
      if (url.endsWith("/.well-known/openid-configuration")) {
        return Response.json({ issuer, userinfo_endpoint: `${issuer}/userinfo` });
      }
      return Response.json({ sub: subject, groups: ["hub"] });
    });
    vi.stubGlobal("fetch", fetchStub);
    const directory = createDirectory();

    expect(await directory.admit(user.id, tokens)).toBe("member");
    subject = "different-subject";
    expect(await directory.admit(user.id, tokens)).toBeNull();

    const warn = vi.spyOn(logger, "warn");
    fetchStub.mockRejectedValueOnce(new Error("private request data"));
    try {
      expect(await directory.admit(user.id, tokens)).toBeNull();
      expect(warn).toHaveBeenLastCalledWith({ userId: user.id }, "could not read the groups at sign-in");
    } finally {
      warn.mockRestore();
    }
  });

  it("requires a current ID token and keeps an existing subject binding", async () => {
    const directory = createDirectory();
    const user = await signedIn("ada@example.org", { groups: ["hub"] });
    expect(await directory.admit(user.id, {})).toBeNull();
    expect(await directory.admit(user.id, user.tokens)).toBe("member");
    const other = { idToken: idToken({ sub: "other", groups: ["hub-admins"] }) };
    expect(await directory.admit(user.id, other)).toBeNull();
    expect((await roleOf(user.id)).role).toBe("member");
  });

  it("refuses to transfer a subject to a different local account", async () => {
    const directory = createDirectory();
    const before = await signedIn("old@example.org", { groups: ["hub"] });
    expect(await directory.admit(before.id, before.tokens)).toBe("member");
    const after = await createUser(null, { email: "new@example.org" });
    expect(await directory.admit(after.id, before.tokens)).toBeNull();
    expect(await roleOf(after.id)).toMatchObject({ role: null, directoryId: null });
    expect(await roleOf(before.id)).toMatchObject({ role: "member", directoryId: "subject-1" });
  });

  it("pins issuer, subject, audience and authorized party", async () => {
    const person = await signedIn("root@example.org", {});
    const directory = createDirectory();
    for (const invalid of [
      { iss: "https://other.invalid" },
      { sub: "" },
      { aud: "other" },
      { aud: ["hub", "other"] },
      { azp: "other" },
    ]) {
      expect(
        await directory.admit(person.id, { idToken: idToken({ ...invalid, groups: ["hub-admins"] }) }),
      ).toBeNull();
    }
    expect(await directory.admit(person.id, person.tokens)).toBeNull();
    expect(
      await directory.admit(person.id, {
        idToken: idToken({ groups: ["hub"], aud: ["hub", "other"], azp: "hub" }),
      }),
    ).toBe("member");
  });

  it("matches groups and subgroups, reads the claim as a list, and skips turned-off groups", async () => {
    process.env.GROUP_ADMINS = "-";
    resetConfigForTests();
    const directory = createDirectory();
    const user = await signedIn("ada@example.org", {});
    const roleFor = (groups: unknown) => directory.admit(user.id, { idToken: idToken({ groups }) });
    expect(await roleFor(["/hub"])).toBe("member");
    expect(await roleFor(["hub/"])).toBe("member");
    expect(await roleFor(["/hub/finance"])).toBe("member");
    expect(await roleFor(["/hub-old"])).toBeNull();
    expect(await roleFor(["/hub-admins"])).toBeNull();
    expect(await roleFor([])).toBeNull();
    expect(await roleFor(["/a", 3, "/hub"])).toBe("member");
    expect(await roleFor("/hub")).toBe("member");
    expect(await roleFor({ path: "/hub" })).toBeNull();
  });

  it("has nothing to sync or check, and sessions end a week after sign-in", async () => {
    const directory = createDirectory();
    expect(directory.sync).toBeNull();
    expect(directory.roleMaxAgeSeconds).toBe(7 * 24 * 60 * 60);
    expect(await directory.status()).toEqual({
      mode: "oidc",
      groups: { member: "/hub", admin: "/hub-admins", superadmin: null, teams: "/teams" },
      syncMinutes: null,
      lastSync: null,
    });

    const admin = await createUser("superadmin");
    const sync = await request("POST", "/api/v1/directory/sync", { userId: admin.id });
    expect(sync.status).toBe(409);
    expect(sync.body.error).toMatchObject({
      code: "conflict",
      message: "Roles come from the sign-in; there is nothing to sync",
    });
    const check = await request("POST", "/api/v1/directory/check", { userId: admin.id });
    expect(check.status).toBe(409);
    const status = await request("GET", "/api/v1/directory", { userId: admin.id });
    expect(status.body).toMatchObject({ mode: "oidc", syncMinutes: null, lastSync: null });

    const member = await createUser("member");
    expect((await request("GET", "/api/v1/directory", { userId: member.id })).status).toBe(403);
  });
});

function fakeKeycloak(
  groups: Record<string, KeycloakUser[]>,
  userGroups: Record<string, string[]> = {},
  teamGroups: { id: string; name: string; members: KeycloakUser[] }[] = [],
): KeycloakClient {
  return {
    async membersOf(path) {
      return new Map((groups[path] ?? []).map((user) => [user.id, user]));
    },
    async userGroups(id) {
      return userGroups[id] ?? [];
    },
    async subgroups() {
      return teamGroups.map((team) => ({ id: team.id, name: team.name, path: `/teams/${team.name}` }));
    },
    async membersOfId(id) {
      const team = teamGroups.find((group) => group.id === id);
      return new Map((team?.members ?? []).map((user) => [user.id, user]));
    },
    async check() {},
  };
}

describe("Keycloak (DIRECTORY=keycloak)", () => {
  beforeEach(async () => {
    process.env.DIRECTORY = "keycloak";
    resetConfigForTests();
    await resetDatabase();
  });

  it("reads the person's groups at sign-in", async () => {
    const directory = createDirectory({ keycloak: fakeKeycloak({}, { "kc-1": ["/hub-admins"] }) });
    const user = await signedIn("ada@example.org", {}, "kc-1");
    expect(await directory.admit(user.id, user.tokens)).toBe("admin");
    expect((await roleOf(user.id)).roleSource).toBe("directory");
  });

  it("refuses a session when Keycloak cannot be read", async () => {
    const directory = createDirectory({
      keycloak: { ...fakeKeycloak({}), userGroups: async () => Promise.reject(new Error("down")) },
    });
    const user = await signedIn("ada@example.org", {}, "kc-2");
    await getDb().update(users).set({ role: "member", directoryId: "kc-2" }).where(eq(users.id, user.id));
    expect(await directory.admit(user.id, user.tokens)).toBeNull();
  });

  it("syncs everyone in the groups with their teams, and removes roles of people who left", async () => {
    const leaver = await createUser("member", { email: "leaver@example.org" });
    await getDb().update(users).set({ directoryId: "kc-old" }).where(eq(users.id, leaver.id));
    const known = await createUser(null, { email: "erin@example.org" });
    await getDb().update(users).set({ directoryId: "kc-erin" }).where(eq(users.id, known.id));
    const erin = {
      id: "kc-erin",
      email: "Erin@example.org",
      emailVerified: true,
      firstName: "Erin",
      lastName: "Example",
    };
    const oscar = { id: "kc-oscar", email: "oscar@example.org", firstName: "Oscar" };
    const result = await createDirectory({
      keycloak: fakeKeycloak(
        {
          "/hub": [
            erin,
            { id: "kc-off", email: "off@example.org", enabled: false },
            { id: "kc-nomail", username: "x" },
          ],
          "/hub-admins": [oscar],
        },
        {},
        [
          { id: "g-eng", name: "Engineering", members: [erin, oscar] },
          {
            id: "g-ops",
            name: "Operations",
            members: [oscar, { id: "kc-outsider", email: "x@example.org" }],
          },
        ],
      ),
    }).sync!.run();
    expect(result).toEqual({ people: 2, skipped: 0 });
    expect(await roleOf(known.id)).toMatchObject({
      role: "member",
      name: "Erin Example",
      directoryId: "kc-erin",
    });
    const [oscarRow] = await getDb().select().from(users).where(eq(users.email, "oscar@example.org"));
    expect(oscarRow).toMatchObject({ role: "admin", roleSource: "directory", name: "Oscar" });
    expect(await teamNames(known.id)).toEqual(["Engineering"]);
    expect(await teamNames(oscarRow!.id)).toEqual(["Engineering", "Operations"]);
    expect((await roleOf(leaver.id)).role).toBeNull();
    const [status] = await getDb().select().from(settings).where(eq(settings.key, "directory"));
    expect(status!.value).toMatchObject({ ok: true, people: 2, message: "Synced 2 people and 2 teams" });

    // A team removed in Keycloak becomes inactive; Erin moves to Operations.
    await createDirectory({
      keycloak: fakeKeycloak({ "/hub": [erin] }, {}, [{ id: "g-ops", name: "Ops", members: [erin] }]),
    }).sync!.run();
    expect(await teamNames(known.id)).toEqual(["Ops"]);
    const teamRows = await getDb().select().from(teams).orderBy(teams.name);
    expect(teamRows.map((team) => [team.name, team.isActive])).toEqual([
      ["Engineering", false],
      ["Ops", true],
    ]);
  });

  it("never takes over an unbound address created during a sync", async () => {
    const ada = { id: "kc-ada", email: "ada@example.org", emailVerified: true, firstName: "Ada" };
    const directory = createDirectory({ keycloak: fakeKeycloak({ "/hub-admins": [ada] }) });
    // The sign-in creates Ada in its own transaction and has not committed yet.
    const signIn = await getPool().connect();
    try {
      await signIn.query("begin");
      await signIn.query("insert into users (name, email) values ('ada', 'ada@example.org')");
      const sync = directory.sync!.run();
      // The sync does not see her and waits on her row; then the sign-in commits.
      await expect
        .poll(async () => {
          const { rows } = await getPool().query<{ waiting: number }>(
            "select count(*)::int as waiting from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()",
          );
          return rows[0]!.waiting;
        })
        .toBeGreaterThan(0);
      await signIn.query("commit");
      expect(await sync).toEqual({ people: 0, skipped: 1 });
    } finally {
      // After a failure the sync must not stay blocked; after the commit this does nothing.
      await signIn.query("rollback");
      signIn.release();
    }
    const [row] = await getDb().select().from(users).where(eq(users.email, "ada@example.org"));
    expect(row).toMatchObject({ role: null, roleSource: null, directoryId: null, name: "ada" });
  });

  it("removes the role of the last person who left the groups", async () => {
    const member = await createUser("member", { email: "ada@example.org" });
    await getDb().update(users).set({ directoryId: "kc-ada" }).where(eq(users.id, member.id));
    // A role from a sign-in under DIRECTORY=oidc, before the switch to Keycloak.
    const earlier = await createUser("member", { email: "bo@example.org" });
    await getDb().update(users).set({ roleSource: "sign_in" }).where(eq(users.id, earlier.id));
    const directory = createDirectory({ keycloak: fakeKeycloak({}) });
    expect(await directory.sync!.run()).toEqual({ people: 0, skipped: 0 });
    expect((await roleOf(member.id)).role).toBeNull();
    expect((await roleOf(earlier.id)).role).toBeNull();
    expect((await directory.status()).lastSync).toMatchObject({ ok: true, people: 0 });
  });

  it("never gives an account bound to another subject to a new holder of its email address", async () => {
    const former = await createUser("member", { email: "kim@example.org" });
    await getDb().update(users).set({ directoryId: "kc-old-kim" }).where(eq(users.id, former.id));
    const directory = createDirectory({
      keycloak: fakeKeycloak({ "/hub-admins": [{ id: "kc-new-kim", email: "kim@example.org" }] }),
    });
    expect(await directory.sync!.run()).toEqual({ people: 0, skipped: 1 });
    // The former holder left the groups: no role, still bound to the old subject.
    expect(await roleOf(former.id)).toMatchObject({ role: null, directoryId: "kc-old-kim" });
    const rows = await getDb().select().from(users).where(eq(users.email, "kim@example.org"));
    expect(rows).toHaveLength(1);
    expect((await directory.status()).lastSync).toMatchObject({
      people: 0,
      skipped: 1,
      message: "Synced 0 people and 0 teams; skipped 1 disabled, conflicting or outdated entries",
    });
  });

  it("refuses to bind an unclaimed account even by a verified email address", async () => {
    const root = await createUser(null, { email: "root@example.org" });
    const claimant = { id: "kc-claimant", email: "root@example.org", emailVerified: false };
    const directory = createDirectory({ keycloak: fakeKeycloak({ "/hub": [claimant] }) });
    expect(await directory.sync!.run()).toEqual({ people: 0, skipped: 1 });
    expect(await roleOf(root.id)).toMatchObject({ directoryId: null });

    const verified = createDirectory({
      keycloak: fakeKeycloak({ "/hub": [{ ...claimant, id: "kc-root", emailVerified: true }] }),
    });
    expect(await verified.sync!.run()).toEqual({ people: 0, skipped: 1 });
    expect(await roleOf(root.id)).toMatchObject({ role: null, directoryId: null });
  });

  it("skips an account that a sign-in binds to another subject while the sync runs", async () => {
    const kim = await createUser(null, { email: "kim@example.org" });
    const signIn = await getPool().connect();
    let running: Promise<unknown> | undefined;
    try {
      const { rows } = await signIn.query<{ pid: number }>("select pg_backend_pid() as pid");
      // The sign-in binds the account and holds the row until it commits.
      await signIn.query("begin");
      await signIn.query("update users set directory_id = 'kc-signed-in' where id = $1", [kim.id]);
      running = createDirectory({
        keycloak: fakeKeycloak({
          "/hub-admins": [{ id: "kc-kim", email: "kim@example.org", emailVerified: true }],
        }),
      }).sync!.run();
      // The sync read the unbound row and now waits for the sign-in's lock.
      await vi.waitFor(
        async () => {
          const blocked = await getPool().query<{ count: number }>(
            "select count(*)::int as count from pg_stat_activity where $1 = any(pg_blocking_pids(pid))",
            [rows[0]!.pid],
          );
          expect(blocked.rows[0]!.count).toBe(1);
        },
        { timeout: 5_000, interval: 20 },
      );
      await signIn.query("commit");
      expect(await running).toEqual({ people: 0, skipped: 1 });
    } finally {
      // After a failure: release the row and the connection (discarded if the
      // rollback fails), then let the sync finish, also with a pool of one.
      const rolledBack = await signIn.query("rollback").then(
        () => true,
        () => false,
      );
      signIn.release(!rolledBack);
      await running?.catch(() => undefined);
    }
    expect(await roleOf(kim.id)).toMatchObject({ role: null, directoryId: "kc-signed-in" });
  });

  it("rechecks team membership as well as roles at sign-in", async () => {
    const person = await signedIn("staff@example.org", {}, "kc-1");
    const groups = { "kc-1": ["/hub", "/teams/Finance/Accounts"] };
    const directory = createDirectory({
      keycloak: fakeKeycloak({}, groups, [{ id: "kc-fin", name: "Finance", members: [] }]),
    });
    expect(await directory.admit(person.id, person.tokens)).toBe("member");
    expect(await teamNames(person.id)).toEqual(["Finance"]);
    groups["kc-1"] = ["/hub"];
    expect(await directory.admit(person.id, person.tokens)).toBe("member");
    expect(await teamNames(person.id)).toEqual([]);
  });

  it("reports the sync interval and the last sync, also a failed one", async () => {
    const directory = createDirectory({
      keycloak: fakeKeycloak({ "/hub": [{ id: "kc-oscar", email: "oscar@example.org" }] }),
    });
    // Two intervals of 15 minutes, plus 5 minutes for the syncs themselves.
    expect(directory.roleMaxAgeSeconds).toBe(2100);
    expect(await directory.status()).toMatchObject({ mode: "keycloak", syncMinutes: 15, lastSync: null });
    await directory.sync!.run();
    expect((await directory.status()).lastSync).toMatchObject({ ok: true, people: 1, skipped: 0 });

    const failing = createDirectory({
      keycloak: { ...fakeKeycloak({}), membersOf: async () => Promise.reject(new Error("Keycloak is down")) },
    });
    await expect(failing.sync!.run()).rejects.toThrow("Keycloak is down");
    expect((await failing.status()).lastSync).toMatchObject({
      ok: false,
      message: "Keycloak is down",
      people: 0,
    });
  });

  it("checks that the service account can read every group that is turned on", async () => {
    process.env.GROUP_ADMINS = "-";
    resetConfigForTests();
    const checked: string[][] = [];
    const directory = createDirectory({
      keycloak: {
        ...fakeKeycloak({}),
        async check(paths) {
          checked.push(paths);
          if (paths.includes("/teams")) throw new Error("The Keycloak group /teams does not exist");
        },
      },
    });
    await expect(directory.sync!.check()).rejects.toThrow("The Keycloak group /teams does not exist");
    expect(checked).toEqual([["/hub", "/teams"]]);
  });
});
