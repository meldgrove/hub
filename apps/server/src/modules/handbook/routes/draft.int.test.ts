import { beforeEach, expect, it, vi } from "vitest";
import { createPage, createSpace, createUser, request, resetDatabase } from "../../../test/handbook";
import * as files from "../files";

vi.mock("../../../auth/resolve", () => import("../../../test/resolve-mock"));

beforeEach(resetDatabase);

it("keeps the previous draft if marking uploads used fails after the upsert", async () => {
  const { id: userId } = await createUser();
  const space = await createSpace({ members: { [userId]: "owner" } });
  const page = await createPage(space, { title: "VPN" });
  const url = `/api/v1/handbook/pages/${page.id}/draft`;
  const store = (markdown: string) => request("PUT", url, { userId, body: { markdown, baseRevision: 1 } });
  const previous = await store("Earlier text");
  expect(previous.status).toBe(200);

  const mark = vi.spyOn(files, "markFilesUsed").mockRejectedValueOnce(new Error("Cannot mark file"));
  try {
    expect((await store("New text with an upload")).status).toBe(500);
    expect(mark).toHaveBeenCalledOnce();
    expect((await request("GET", url, { userId })).body).toEqual(previous.body);
  } finally {
    mark.mockRestore();
  }
});
