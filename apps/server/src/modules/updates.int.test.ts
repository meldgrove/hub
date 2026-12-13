import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import { startFakeUpdater, updaterStatus, type FakeUpdater } from "@meldgrove/ui/updates/testing";
import { resetConfigForTests } from "../config";
import { getDb } from "../db/client";
import { auditLog } from "../db/schema";
import { createUser, request, resetDatabase } from "../test/helpers";
vi.mock("../auth/resolve", () => import("../test/resolve-mock"));

const token = "synthetic-update-token-for-the-test-suite";
const path = "/api/v1/admin/updates";
let updater: FakeUpdater;
let admin: string;
beforeAll(async () => {
  updater = await startFakeUpdater({ token });
  process.env.UPDATER_URL = updater.url;
  process.env.UPDATER_TOKEN = token;
  resetConfigForTests();
});
afterAll(async () => {
  await updater.close();
  delete process.env.UPDATER_URL;
  delete process.env.UPDATER_TOKEN;
  resetConfigForTests();
});
beforeEach(async () => {
  await resetDatabase();
  admin = (await createUser("superadmin")).id;
  updater.calls.length = 0;
  updater.respond(() => ({ body: updaterStatus() }));
});
describe("Hub updates", () => {
  it("requires a signed-in superadmin before querying the updater", async () => {
    const member = (await createUser("member")).id;
    const ordinary = (await createUser("admin")).id;
    for (const suffix of ["", "/check", "/install", "/channel"]) {
      const method = suffix ? "POST" : "GET";
      expect((await request(method, path + suffix, { userId: member })).status).toBe(403);
      expect((await request(method, path + suffix, { userId: ordinary })).status).toBe(403);
      expect((await request(method, path + suffix, {})).status).toBe(401);
    }
    expect(updater.calls).toEqual([]);
    const status = await request("GET", path, { userId: admin });
    expect(status.status).toBe(200);
    expect(status.body.reachable).toBe(true);
    expect(status.headers.get("cache-control")).toContain("no-store");
  });
  const channels = ["stable", "unstable", "main", "manual"] as const;
  it.each(channels)("saves and audits the %s update mode", async (channel) => {
    const status = updaterStatus({
      channels: [...channels],
      channel,
      automatic: channel !== "manual",
      available: null,
    });
    updater.respond(() => ({ body: status }));
    const response = await request("POST", path + "/channel", { userId: admin, body: { channel } });
    expect(response.status).toBe(200);
    expect(response.body.updater).toEqual(status);
    expect(updater.calls).toEqual([
      { method: "POST", path: "/v1/channel", body: { channel }, authorization: `Bearer ${token}` },
    ]);
    expect(await getDb().select().from(auditLog)).toMatchObject([
      { actorUserId: admin, action: "update.channel", entityId: channel },
    ]);
  });
  it("skips the audit when an older updater still reports Stable", async () => {
    const response = await request("POST", path + "/channel", { userId: admin, body: { channel: "manual" } });
    expect(response.status).toBe(409);
    expect(await getDb().select().from(auditLog)).toEqual([]);
  });
  it("refuses Preview and incomplete offers, forwarding the confirmed digest only", async () => {
    const offer = { source: "main", version: "0.2.1-main.3", digest: "sha256:" + "a".repeat(64) };
    expect(
      (await request("POST", path + "/channel", { userId: admin, body: { channel: "preview" } })).status,
    ).toBe(400);
    expect(
      (await request("POST", path + "/install", { userId: admin, body: { version: offer.version } })).status,
    ).toBe(400);
    expect(updater.calls).toEqual([]);
    updater.respond(() => ({ status: 202, body: updaterStatus() }));
    expect((await request("POST", path + "/install", { userId: admin, body: offer })).status).toBe(202);
    expect(updater.calls).toEqual([
      { method: "POST", path: "/v1/install", body: offer, authorization: "Bearer " + token },
    ]);
    const [entry] = await getDb().select().from(auditLog);
    expect(entry?.actorUserId).toBe(admin);
    expect(entry?.summary).toContain(offer.digest);
  });
});
