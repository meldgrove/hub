import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItkbPage } from "@hub/shared/api/itkb";
import { resetConfigForTests } from "../../config";
import { enableModule } from "../../core/modules";
import { getDb } from "../../db/client";
import { indexKnowledge } from "../../knowledge/indexer";
import { createUser, request, resetDatabase, testApp } from "../../test/helpers";
import { signatureOf } from "./hooks";
import { itkbKnowledge } from "./knowledge";
import { itkbPages } from "./schema";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

const db = getDb();
const HOOK = "/api/v1/hooks/itkb";
const SECRET = "a-webhook-secret-of-at-least-32-characters";
const STAFF = "/example/tools/knowledge-base";

function page(id: string, overrides: Partial<ItkbPage> = {}): ItkbPage {
  return {
    id,
    title: `Page ${id}`,
    description: `About ${id}.`,
    search_terms: [],
    page_type: "tool",
    status: "active",
    visibility: "staff",
    allowed_groups: [STAFF],
    last_updated: "2026-11-20",
    source_path: `docs/software/${id}.md`,
    rendered_url: `https://it.example.org/software/${id}/`,
    agent: { confidence: "verified", can_answer: true, escalation: "IT desk" },
    ...overrides,
  };
}

/** A delivery as the site sends it: signed, from its own server (no origin, no cookies). */
async function deliver(
  payload: unknown,
  options: { secret?: string; timestamp?: number; body?: string } = {},
) {
  const body = options.body ?? JSON.stringify(payload);
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  const response = await testApp().request(HOOK, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "itkb-timestamp": timestamp,
      "itkb-signature": signatureOf(options.secret ?? SECRET, timestamp, body),
    },
    body,
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test responses are read loosely
  return { status: response.status, body: (await response.json()) as any };
}

const changed = (value: ItkbPage, chunks = [`# ${value.title}`, `Text of ${value.id}.`]) =>
  deliver({ event: "page.changed", page: value, chunks: chunks.map((text) => ({ text })) });

const index = () => indexKnowledge(db, new Map([["itkb", itkbKnowledge]]), new AbortController().signal);

const stored = async () =>
  (await db.select({ id: itkbPages.id }).from(itkbPages)).map((row) => row.id).sort();

let admin: { id: string };

beforeEach(async () => {
  await resetDatabase();
  process.env.ITKB_WEBHOOK_SECRET = SECRET;
  process.env.ITKB_GROUPS = `${STAFF}/, /example/roles/everyone`;
  resetConfigForTests();
  admin = await createUser("admin", { email: "ada@example.org" });
});

afterAll(() => {
  delete process.env.ITKB_WEBHOOK_SECRET;
  delete process.env.ITKB_GROUPS;
  resetConfigForTests();
});

describe("the IT knowledge base's webhook", () => {
  it("takes only signed, recent deliveries", async () => {
    const delivery = { event: "page.changed", page: page("vpn"), chunks: [{ text: "Connect." }] };
    expect((await deliver(delivery, { secret: "another-secret-of-at-least-32-characters" })).status).toBe(
      401,
    );
    const old = await deliver(delivery, { timestamp: Math.floor(Date.now() / 1000) - 600 });
    expect(old.status).toBe(401);
    expect(old.body.error.message).toBe("Invalid signature");
    const unsigned = await testApp().request(HOOK, { method: "POST", body: JSON.stringify(delivery) });
    expect(unsigned.status).toBe(401);
    expect((await deliver(null, { body: "not json" })).status).toBe(400);
    const wrong = await deliver({ event: "page.changed", page: { id: "vpn" }, chunks: [] });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toBe("Not a delivery of the IT knowledge base");
    expect(await stored()).toEqual([]);

    const ok = await deliver(delivery);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true, message: "Stored" });
    expect(await stored()).toEqual(["vpn"]);
  });

  it("is off without a secret, and while the module is off", async () => {
    delete process.env.ITKB_WEBHOOK_SECRET;
    resetConfigForTests();
    const unset = await changed(page("vpn"));
    expect(unset.status).toBe(503);
    expect(unset.body.error.code).toBe("not_set_up");

    process.env.ITKB_WEBHOOK_SECRET = SECRET;
    resetConfigForTests();
    await enableModule(db, "itkb", false);
    const off = await changed(page("vpn"));
    expect(off.status).toBe(404);
    expect(off.body.error.code).toBe("module_off");
    expect(await stored()).toEqual([]);
  });

  it("keeps only the pages every member may read, and removes what the export no longer lists", async () => {
    expect((await changed(page("vpn"))).body.message).toBe("Stored");
    expect((await changed(page("guide", { visibility: "public", allowed_groups: [] }))).status).toBe(200);
    expect((await changed(page("wifi", { allowed_groups: ["example/roles/everyone"] }))).status).toBe(200);
    const operators = await changed(page("payroll", { allowed_groups: ["/example/roles/hr-operators"] }));
    expect(operators.body.message).toBe("Left out: not for everyone or not meant for answers");
    const notForAnswers = page("draft", { agent: { can_answer: false } });
    expect((await changed(notForAnswers)).body.message).toBe(
      "Left out: not for everyone or not meant for answers",
    );
    expect(await stored()).toEqual(["guide", "vpn", "wifi"]);

    // A page that is now only for operators goes.
    await changed(page("wifi", { allowed_groups: ["/example/roles/it-operators"] }));
    expect(await stored()).toEqual(["guide", "vpn"]);

    const completed = await deliver({ event: "export.completed", source_version: "abc", page_ids: ["vpn"] });
    expect(completed.body).toEqual({ ok: true, message: "Removed 1 page" });
    expect(await stored()).toEqual(["vpn"]);
    const again = await deliver({ event: "export.completed", source_version: "abc", page_ids: ["vpn"] });
    expect(again.body.message).toBe("Nothing to remove");
  });
});

describe("IT knowledge base pages in search", () => {
  it("are found, link to the site, and leave the index when removed", async () => {
    await changed(
      page("vpn", {
        title: "Connect to the VPN",
        description: "How to reach internal services from home.",
        search_terms: ["remote access"],
        agent: { confidence: "draft", can_answer: true, escalation: "IT desk" },
      }),
      ["# Connect to the VPN", "Open WireGuard and import the profile from the IT portal."],
    );
    await index();

    const results = await request("GET", "/api/v1/search?q=wireguard", { userId: admin.id });
    expect(results.status).toBe(200);
    expect(results.body.items).toEqual([
      expect.objectContaining({
        id: "itkb:vpn",
        source: "itkb",
        type: "page",
        title: "Connect to the VPN",
        path: "https://it.example.org/software/vpn/",
        status: "draft guidance",
        date: "2026-11-20T00:00:00.000Z",
      }),
    ]);
    // Its search terms count too.
    const terms = await request("GET", "/api/v1/search?q=remote%20access", { userId: admin.id });
    expect(terms.body.items.map((item: { id: string }) => item.id)).toEqual(["itkb:vpn"]);

    const document = await request("GET", "/api/v1/search/documents/itkb:vpn", { userId: admin.id });
    expect(document.body).toMatchObject({
      summary: "How to reach internal services from home.",
      metadata: { section: "software", pageType: "tool", escalation: "IT desk" },
    });
    expect(document.body.body).toContain("Open WireGuard");

    // Bots get the site's address.
    const token = await request("POST", "/api/v1/agents/service-tokens", {
      userId: admin.id,
      body: { name: "Crew" },
    });
    const bot = await request("POST", "/api/v1/knowledge/search", {
      token: token.body.secret,
      body: { query: "wireguard" },
      headers: { origin: "https://crew.example.org" },
    });
    expect(bot.status).toBe(200);
    expect(bot.body.results).toEqual([
      expect.objectContaining({
        id: "itkb:vpn",
        url: "https://it.example.org/software/vpn/",
        source: "itkb",
      }),
    ]);
    expect(bot.body.results[0].text).toContain("Open WireGuard");

    await enableModule(db, "itkb", false);
    const off = await request("GET", "/api/v1/search?q=wireguard", { userId: admin.id });
    expect(off.body.items).toEqual([]);
    await enableModule(db, "itkb", true);

    await deliver({ event: "export.completed", source_version: null, page_ids: ["other"] });
    await index();
    const gone = await request("GET", "/api/v1/search?q=wireguard", { userId: admin.id });
    expect(gone.body.items).toEqual([]);
  });
});
