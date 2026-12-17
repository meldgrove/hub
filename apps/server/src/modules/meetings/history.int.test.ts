import { beforeEach, expect, it, vi } from "vitest";
import { createUser, request, resetDatabase } from "../../test/helpers";

vi.mock("../../auth/resolve", () => import("../../test/resolve-mock"));

beforeEach(resetDatabase);

it("loads old transcripts only on demand while keeping the full response for existing clients", async () => {
  const { id: userId } = await createUser("member", { name: "Ada" });
  const created = await request("POST", "/api/v1/meetings/logs", {
    userId,
    body: {
      title: "Review",
      startsAt: "2026-12-10T11:00:00Z",
      endsAt: "2026-12-10T11:15:00Z",
      attendeeIds: [],
    },
  });
  expect(created.status).toBe(201);
  const url = `/api/v1/meetings/logs/${created.body.id}`;
  const change = (transcript: string, updatedAt: string | null) =>
    request("PUT", `${url}/transcript`, { userId, body: { transcript, updatedAt } });
  const original = "x".repeat(100_000);
  expect((await change(original, null)).status).toBe(200);
  const first = await request("GET", `${url}?history=omit`, { userId });
  expect((await change("Revised", first.body.transcriptUpdatedAt)).status).toBe(200);

  const legacy = await request("GET", url, { userId });
  const compact = await request("GET", `${url}?history=omit`, { userId });
  expect(JSON.stringify(compact.body).length).toBeLessThan(5_000);
  expect(compact.body).toEqual({ ...legacy.body, history: [] });
  const history = await request("GET", `${url}/history`, { userId });
  expect(legacy.body.history[0].after).toBe("Revised");
  expect(legacy.body.history[1].after).toBe(original);
  expect(history.body).toHaveLength(legacy.body.history.length);
  expect(history.body[1].after).toBeNull();
  expect(history.body[0]).toMatchObject({
    actor: { id: userId, name: "Ada" },
    action: "transcript.changed",
    before: original,
    after: null,
  });
  expect((await request("GET", `${url}/history`)).status).toBe(401);
  expect((await request("GET", `/api/v1/meetings/logs/${userId}/history`, { userId })).status).toBe(404);
});
