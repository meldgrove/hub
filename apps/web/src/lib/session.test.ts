import { afterEach, expect, it, vi } from "vitest";
import { endSession } from "./session";

afterEach(() => vi.unstubAllGlobals());

it("ends the session with a direct request and hands on the provider's sign-out", async () => {
  const native = { native: true, url: "https://login.example.org/end" };
  const fetch = vi.fn(() => Promise.resolve(Response.json(native)));
  vi.stubGlobal("fetch", fetch);
  expect(await endSession()).toEqual(native);
  expect(fetch).toHaveBeenCalledWith(
    "/api/auth/sign-out",
    expect.objectContaining({ method: "POST", body: '{"disableRedirect":true}' }),
  );
  fetch.mockResolvedValueOnce(new Response(null, { status: 500 }));
  expect(await endSession()).toBeNull();
});
