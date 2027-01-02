import { afterEach, expect, it, vi } from "vitest";
import { endSession, finishSignOut, verifyPasskey } from "./session";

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

it("posts the hint and fixed return URI to IAM without putting the token in the URL", () => {
  const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => undefined);
  try {
    const url = "https://login.example.org/end";
    const hint = "test-hint";
    const returnTo = window.location.origin + "/sign-in";
    finishSignOut({ url, id_token_hint: hint, post_logout_redirect_uri: returnTo });
    expect(submit).toHaveBeenCalledOnce();
    const form = document.querySelector("form")!;
    expect(form.action).toBe(url);
    expect(form.method).toBe("post");
    expect(Object.fromEntries(new FormData(form))).toEqual({
      id_token_hint: hint,
      post_logout_redirect_uri: returnTo,
    });
    form.remove();
  } finally {
    submit.mockRestore();
  }
});

it("verifies a passkey with a direct request and returns to the current page", async () => {
  const fetch = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(Response.json({})));
  vi.stubGlobal("fetch", fetch);
  await verifyPasskey();
  expect(fetch.mock.calls[0]?.[0]).toBe("/api/auth/sign-in/social");
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1].body))).toEqual({
    provider: "oidc",
    callbackURL: window.location.pathname + window.location.search + window.location.hash,
    errorCallbackURL: "/sign-in",
    additionalParams: { prompt: "login", max_age: "0" },
  });
});
