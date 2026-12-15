import { createHmac, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { it, beforeEach, afterEach, expect, vi } from "vitest";
import { names, peers } from "@hub/shared/api/switcher";
import { getDb } from "../../db/client";
import { users, switcherPairs } from "../../db/schema";
import { config, resetConfigForTests } from "../../config";
import { resetDatabase, createUser, request } from "../../test/helpers";
import { switchAccess, switchIdentity } from "../../switch-access";
import { change, receive, list } from "./service";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));
const address = (app: string) => "https://" + app + ".example.org";
const origin = address("hub");
const nonce = () => randomBytes(32).toString("base64url");
const db = getDb();
const credentials = new Map<string, string>();
function fakePeers(legacy = false) {
  const check = vi.fn(async (url: string, options: RequestInit) => {
    expect(options.redirect).toBe("error");
    const app = peers.find((id) => address(id) + "/api/v1/hooks/switcher" === url);
    if (!app) throw new Error("unknown app");
    const step = JSON.parse(String(options.body));
    if (step.action === "connect") {
      const peer = legacy && app === "backup" ? "backups" : app;
      const confirm = { ...step, action: "confirm", app: peer };
      expect(await receive(address(app), origin, { ...confirm, code: nonce() })).toBeNull();
      expect(await receive(address(app), origin, confirm)).toEqual({ ok: true });
      const token = nonce();
      credentials.set(app, token);
      return Response.json({ app: peer, token });
    }
    return Response.json({ ok: credentials.get(app) === step.token });
  });
  vi.stubGlobal("fetch", check);
  return check;
}
beforeEach(async () => {
  vi.stubEnv("APP_URL", origin);
  for (const app of peers) vi.stubEnv(app.toUpperCase() + "_ORIGIN", address(app));
  resetConfigForTests();
  await resetDatabase();
  credentials.clear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetConfigForTests();
});
it("only a superadmin can connect. A member can switch without any peer session", async () => {
  const remote = fakePeers();
  const admin = await createUser("admin");
  const owner = await createUser("superadmin");
  const member = await createUser("member");
  const body = { action: "connect", app: "event", code: nonce() };
  const headers = { origin };
  const post = (userId: string) => request("POST", "/api/v1/switcher", { userId, headers, body });
  expect((await post(admin.id)).status).toBe(403);
  expect((await request("GET", "/api/v1/switcher/settings", { userId: admin.id })).status).toBe(403);
  expect(remote).not.toHaveBeenCalled();
  expect((await post(owner.id)).status).toBe(200);
  expect(JSON.parse(String(remote.mock.calls[0]?.[1].body)).identity).toEqual({
    issuer: config().OIDC_ISSUER,
    subject: owner.directoryId,
  });
  const response = await request("GET", "/api/v1/switcher", { userId: member.id });
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.body).toEqual({
    applications: [{ id: "event", name: "Event", origin: address("event") }],
  });
  expect(JSON.stringify(await db.select().from(switcherPairs))).not.toContain(credentials.get("event"));
  expect(await change(await switchIdentity(admin.id), { action: "disconnect", app: "event" })).toBe(false);
});
it("keeps an existing Backup connection across the rename and accepts v2 messages", async () => {
  vi.stubEnv("BACKUP_ORIGIN", undefined);
  vi.stubEnv("BACKUPS_ORIGIN", address("backup"));
  resetConfigForTests();
  fakePeers(true);
  const person = await switchIdentity((await createUser("superadmin")).id);
  const connect = () => change(person, { action: "connect", app: "backup", code: nonce() });
  expect(await connect()).toBe(true);
  const switchTo = [{ id: "backup", name: "Backup", origin: address("backup") }];
  expect(await list(person)).toEqual(switchTo);
  // Simulate the row created before the rename.
  await db.update(switcherPairs).set({ id: "backups" }).where(eq(switcherPairs.id, "backup"));
  expect(await list(person)).toEqual(switchTo);
  const disconnect = (app: string) =>
    receive(address("backup"), origin, { action: "disconnect", app, token: credentials.get("backup") });
  expect(await disconnect("backups")).toEqual({ ok: true });
  expect(await list(person)).toEqual([]);
  expect(await connect()).toBe(true);
  await db.update(switcherPairs).set({ id: "backups" }).where(eq(switcherPairs.id, "backup"));
  expect(await connect()).toBe(true);
  expect(await db.select({ id: switcherPairs.id }).from(switcherPairs)).toEqual([{ id: "backup" }]);
  expect(await disconnect("backup")).toEqual({ ok: true });
});
it("filters all five peers independently and brokers direct switching without granting Hub access", async () => {
  const remote = fakePeers();
  const owner = await createUser("superadmin");
  const person = await switchIdentity(owner.id);
  for (const app of peers) expect(await change(person, { app, action: "connect", code: nonce() })).toBe(true);
  expect(await list(person)).toEqual(peers.map((id) => ({ id, name: names[id], origin: address(id) })));
  const sender = "crm";
  const step = { action: "list", app: sender, identity: person, token: credentials.get(sender) };
  const fromCrm = () => receive(address(sender), origin, step);
  const menu = await fromCrm();
  expect(menu?.applications?.map((link) => link.id)).toEqual(["hub", "event", "iam", "helpdesk", "backups"]);
  expect(await receive(address("event"), origin, step)).toBeNull();
  expect(await receive(address(sender), origin, { ...step, token: nonce() })).toBeNull();
  remote.mockResolvedValueOnce(Response.json({ ok: false }));
  remote.mockRejectedValueOnce(new Error("offline"));
  const partial = await fromCrm();
  expect(partial?.applications).toHaveLength(3);
  await db.update(users).set({ staffDisabled: true }).where(eq(users.id, owner.id));
  expect(await list(person)).toEqual([]);
  expect((await fromCrm())?.applications?.map((link) => link.id)).toEqual([
    "event",
    "iam",
    "helpdesk",
    "backups",
  ]);
  expect(
    await receive(address(sender), origin, { app: sender, action: "disconnect", token: step.token }),
  ).toEqual({ ok: true });
  expect(await fromCrm()).toBeNull();
});
it("keeps CRM visible after sign-out only for an enabled, exact Keycloak group match", async () => {
  vi.stubEnv("DIRECTORY", "keycloak");
  resetConfigForTests();
  await resetDatabase();
  const remote = fakePeers();
  const owner = await switchIdentity((await createUser("superadmin")).id);
  const person = await switchIdentity((await createUser("member")).id);
  if (!person) throw new Error("Missing member");
  expect(await change(owner, { app: "crm", action: "connect", code: nonce() })).toBe(true);
  const hash = createHmac("sha256", credentials.get("crm")!)
    .update(JSON.stringify(["switcher-group", person.issuer, person.subject, "/staff"]))
    .digest("base64url");
  let enabled = true;
  let path: string | undefined = "/staff";
  const user = person.issuer.replace("/realms/", "/admin/realms/") + "/users/" + person.subject;
  remote.mockImplementation(async (url) => {
    if (url === address("crm") + "/api/v1/hooks/switcher")
      return Response.json({ keycloakGroupHashes: [hash] });
    if (url === person.issuer + "/protocol/openid-connect/token")
      return Response.json({ access_token: "keycloak" });
    if (url === user) return Response.json({ id: person.subject, enabled });
    if (url.startsWith(user + "/groups?")) return Response.json([{ id: "g1", name: "staff", path }]);
    throw new Error("Unexpected request");
  });
  expect(await list(person)).toEqual([{ id: "crm", name: "CRM", origin: address("crm") }]);
  path = "/staff/other";
  expect(await list(person)).toEqual([]);
  path = undefined;
  expect(await list(person)).toEqual([]);
  path = "/staff";
  enabled = false;
  expect(await list(person)).toEqual([]);
  remote.mockResolvedValueOnce(Response.json({ keycloakGroupHashes: [hash] }));
  remote.mockRejectedValueOnce(new Error("Directory offline"));
  expect(await list(person)).toEqual([]);
  enabled = true;
  remote.mockClear();
  remote.mockResolvedValueOnce(Response.json({ ok: false }));
  expect(await list(person)).toEqual([]);
  expect(remote).toHaveBeenCalledTimes(1);
});

it("shares one live check across the menu and respects each app's group rules", async () => {
  vi.stubEnv("DIRECTORY", "keycloak");
  resetConfigForTests();
  await resetDatabase();
  const remote = fakePeers();
  const owner = await switchIdentity((await createUser("superadmin")).id);
  for (const app of peers) expect(await change(owner, { app, action: "connect", code: nonce() })).toBe(true);
  const user = await createUser("member");
  const person = await switchIdentity(user.id);
  if (!person) throw new Error("Missing member");
  await db
    .update(users)
    .set({ roleCheckedAt: new Date(1) })
    .where(eq(users.id, user.id));
  const account = person.issuer.replace("/realms/", "/admin/realms/") + "/users/" + person.subject;
  let paths = ["/hub/people", "/staff"];
  let reads = 0;
  remote.mockImplementation(async (url) => {
    const peer = peers.find((id) => url === address(id) + "/api/v1/hooks/switcher");
    if (peer) {
      const hash = createHmac("sha256", credentials.get(peer)!)
        .update(JSON.stringify(["switcher-group", person.issuer, person.subject, "/staff"]))
        .digest("base64url");
      return Response.json({ keycloakGroupHashes: [hash] });
    }
    if (url === person.issuer + "/protocol/openid-connect/token")
      return Response.json({ access_token: "keycloak" });
    if (url === account) return Response.json({ id: person.subject, enabled: true });
    if (url.startsWith(account + "/groups?")) {
      reads++;
      return Response.json(paths.map((path) => ({ id: path, name: "staff", path })));
    }
    throw new Error("Unexpected request");
  });
  const fromEvent = async () => {
    const menu = await receive(address("event"), origin, {
      action: "list",
      app: "event",
      identity: person,
      token: credentials.get("event"),
    });
    return menu?.applications?.map((link) => link.name);
  };
  expect(await fromEvent()).toEqual(["Hub", "CRM", "IAM", "Helpdesk", "Backup"]);
  expect(reads).toBe(1);
  expect(await switchAccess(person)).toBeNull();
  expect(await list(person)).toEqual([]);
  paths = ["/staff/operations"];
  expect(await fromEvent()).toEqual(["Helpdesk"]);
  paths = ["/staff-other"];
  expect(await fromEvent()).toEqual([]);
  expect(reads).toBe(3);
  await db.update(users).set({ staffDisabled: true }).where(eq(users.id, user.id));
  paths = ["/hub"];
  expect(await fromEvent()).toEqual([]);
});

it("hides stale links when a connection is removed during a check", async () => {
  const remote = fakePeers();
  const person = await switchIdentity((await createUser("superadmin")).id);
  await change(person, { action: "connect", app: "crm", code: nonce() });
  remote.mockImplementationOnce(async () => {
    await change(person, { action: "disconnect", app: "crm" });
    return Response.json({ ok: true });
  });
  expect(await list(person)).toEqual([]);
});
