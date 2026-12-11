import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { auditLog } from "../db/schema";
import { getSetting, putSetting } from "./settings";
import { createUser, request, resetDatabase } from "../test/helpers";
import { moduleJobs } from "../worker";
import { activeModules, enableModule } from "./modules";

vi.mock("../auth/resolve", () => import("../test/resolve-mock"));

const db = getDb();
let member: string;
let admin: string;

beforeEach(async () => {
  await resetDatabase();
  member = (await createUser("member")).id;
  admin = (await createUser("admin")).id;
});

const turn = (id: string, enabled: boolean) =>
  request("PUT", `/api/v1/modules/${id}`, { userId: admin, body: { enabled } });

describe("modules", () => {
  it("are all on until an admin turns one off", async () => {
    const list = await request("GET", "/api/v1/modules", { userId: admin });
    expect(list.status).toBe(200);
    expect(list.body.modules).toEqual([
      { id: "connections", enabled: true, active: true },
      { id: "brief", enabled: true, active: true },
      { id: "logbook", enabled: true, active: true },
      { id: "projects", enabled: true, active: true },
      { id: "meetings", enabled: true, active: true },
      { id: "handbook", enabled: true, active: true },
    ]);
    expect((await request("GET", "/api/v1/me", { userId: member })).body.modules).toEqual([
      "connections",
      "brief",
      "logbook",
      "projects",
      "meetings",
      "handbook",
    ]);
  });

  it("ignore a stored choice for a module the Hub no longer has", async () => {
    // The IT knowledge base's webhook (itkb) was a module that could be turned off.
    await putSetting(db, "modules", { off: ["itkb", "logbook"] });
    const list = await request("GET", "/api/v1/modules", { userId: admin });
    expect(list.status).toBe(200);
    expect(list.body.modules.map((module: { id: string }) => module.id)).toEqual([
      "connections",
      "brief",
      "logbook",
      "projects",
      "meetings",
      "handbook",
    ]);
    expect(list.body.modules).toContainEqual({ id: "logbook", enabled: false, active: false });
    expect([...(await activeModules(db))]).toEqual([
      "connections",
      "brief",
      "projects",
      "meetings",
      "handbook",
    ]);
    expect((await request("GET", "/api/v1/me", { userId: member })).body.modules).toEqual([
      "connections",
      "brief",
      "projects",
      "meetings",
      "handbook",
    ]);
    expect((await request("POST", "/api/v1/hooks/itkb", { body: {} })).status).toBe(404);
    // The next change keeps only the modules the Hub has.
    expect((await turn("projects", false)).status).toBe(200);
    expect(await getSetting(db, "modules")).toEqual({ off: ["logbook", "projects"] });
  });

  it("are turned on and off by admins only", async () => {
    expect((await request("GET", "/api/v1/modules")).status).toBe(401);
    expect((await request("GET", "/api/v1/modules", { userId: member })).status).toBe(403);
    const denied = await request("PUT", "/api/v1/modules/logbook", {
      userId: member,
      body: { enabled: false },
    });
    expect(denied.status).toBe(403);
    expect((await turn("chat", false)).status).toBe(404);
    expect((await request("PUT", "/api/v1/modules/logbook", { userId: admin, body: {} })).status).toBe(422);
    expect(await activeModules(db)).toContain("logbook");
  });

  it("that are off answer 404, keep their data and come back when turned on", async () => {
    const created = await request("POST", "/api/v1/logbook/entries", {
      userId: member,
      body: {
        type: "update",
        title: "Office closed on Friday",
        summary: "The office is closed on Friday.",
        impact: "small",
        personalDataConfirmed: true,
      },
    });
    expect(created.status).toBe(201);

    const off = await turn("logbook", false);
    expect(off.status).toBe(200);
    expect(off.body.modules).toContainEqual({ id: "logbook", enabled: false, active: false });
    const timeline = await request("GET", "/api/v1/logbook/timeline", { userId: member });
    expect(timeline.status).toBe(404);
    expect(timeline.body.error.code).toBe("module_off");
    expect((await request("GET", "/api/v1/me", { userId: member })).body.modules).toEqual([
      "connections",
      "brief",
      "projects",
      "meetings",
      "handbook",
    ]);
    // The rest of the Hub works as before.
    expect((await request("GET", "/api/v1/people", { userId: member })).status).toBe(200);
    expect((await request("GET", "/api/v1/brief", { userId: member })).status).toBe(200);

    expect((await turn("logbook", true)).status).toBe(200);
    const back = await request("GET", "/api/v1/logbook/timeline", { userId: member });
    expect(back.status).toBe(200);
    expect(back.body.items.map((item: { title: string }) => item.title)).toEqual(["Office closed on Friday"]);

    const entries = await db.select().from(auditLog).where(eq(auditLog.entityType, "module"));
    expect(entries.map((entry) => [entry.action, entry.entityId, entry.summary])).toEqual(
      expect.arrayContaining([
        ["module.disabled", "logbook", "Module logbook turned off"],
        ["module.enabled", "logbook", "Module logbook turned on"],
      ]),
    );
  });

  it("are off while a module they need is off", async () => {
    await turn("connections", false);
    const list = await request("GET", "/api/v1/modules", { userId: admin });
    expect(list.body.modules).toEqual([
      { id: "connections", enabled: false, active: false },
      { id: "brief", enabled: true, active: false },
      { id: "logbook", enabled: true, active: true },
      { id: "projects", enabled: true, active: true },
      { id: "meetings", enabled: true, active: true },
      { id: "handbook", enabled: true, active: true },
    ]);
    for (const path of ["/api/v1/connections", "/api/v1/overview/meetings", "/api/v1/brief"]) {
      expect((await request("GET", path, { userId: member })).status, path).toBe(404);
    }
    // The AI model belongs to the whole Hub.
    expect((await request("GET", "/api/v1/ai", { userId: admin })).status).toBe(200);
    await turn("connections", true);
    expect((await request("GET", "/api/v1/brief", { userId: member })).status).toBe(200);
  });

  it("skip their scheduled jobs while off", async () => {
    const run = vi.fn(async () => "ran");
    const schedule = { task: "test", monitor: "hub-test", minutes: 5, firstDelayMs: 0, run };
    const [logbookJob, coreJob] = moduleJobs([
      { id: "logbook", jobs: [schedule] },
      { id: "people", core: true, jobs: [schedule] },
    ]);
    const signal = new AbortController().signal;
    await enableModule(db, "logbook", false);
    expect(await logbookJob!.run(signal)).toBe("module off");
    expect(run).not.toHaveBeenCalled();
    expect(await coreJob!.run(signal)).toBe("ran");
    await enableModule(db, "logbook", true);
    expect(await logbookJob!.run(signal)).toBe("ran");
    expect(run).toHaveBeenCalledTimes(2);
  });
});
