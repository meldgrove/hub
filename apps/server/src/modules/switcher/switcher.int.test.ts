import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { it, beforeEach, afterEach, expect, vi } from "vitest";
import { names, peers } from "@hub/shared/api/switcher";
import { getDb } from "../../db/client";
import { users, switcherPairs } from "../../db/schema";
import { config, resetConfigForTests } from "../../config";
import { resetDatabase, createUser, request } from "../../test/helpers";
import { switchIdentity } from "../../switch-access";
import { change, receive, list } from "./service";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));
const address = (app: string) => "https://" + app + ".example.org";
const origin = address("hub");
const nonce = () => randomBytes(32).toString("base64url");
const db = getDb();
const credentials = new Map<string, string>();
function fakePeers() {
  const check = vi.fn(async (url: string, options: RequestInit) => {
    expect(options.redirect).toBe("error");
    const app = peers.find((id) => address(id) + "/api/v1/hooks/switcher" === url);
    if (!app) throw new Error("unknown app");
    const step = JSON.parse(String(options.body));
    if (step.action === "connect") {
      const confirm = { ...step, action: "confirm", app };
      expect(await receive(address(app), origin, { ...confirm, code: nonce() })).toBeNull();
      expect(await receive(address(app), origin, confirm)).toEqual({ ok: true });
      const token = nonce();
      credentials.set(app, token);
      return Response.json({ app, token });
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
    applications: [{ id: "event", name: "Meldgrove Event", origin: address("event") }],
  });
  expect(JSON.stringify(await db.select().from(switcherPairs))).not.toContain(credentials.get("event"));
  expect(await change(await switchIdentity(admin.id), { action: "disconnect", app: "event" })).toBe(false);
});
it("filters all five peers independently and brokers direct switching without granting Hub access", async () => {
  const remote = fakePeers();
  const owner = await createUser("superadmin");
  const person = await switchIdentity(owner.id);
  for (const app of peers) expect(await change(person, { app, action: "connect", code: nonce() })).toBe(true);
  expect(await list(person)).toEqual(
    peers.map((id) => ({ id, name: "Meldgrove " + names[id], origin: address(id) })),
  );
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
