import { nativeLogoutSchema } from "@hub/shared/api/users";

/** Loads the page again for whoever is signed in now. Nothing in the page's memory stays. */
export const startOver = () => window.location.reload();

/**
 * A request to /api/auth without the sign-in library (`auth-client.ts`): its
 * file may be gone after an update, and these must always work.
 */
async function postAuth(path: string, body: object): Promise<unknown> {
  const response = await fetch(`/api/auth${path}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  return response.ok ? response.json() : null;
}

/** Ends the session at the server; what it answers is for `finishSignOut`. */
export const endSession = () => postAuth("/sign-out", { disableRedirect: true });

/** Signs in again and returns to the same page. Never replay a privileged mutation automatically. */
export async function verifyPasskey() {
  const { pathname, search, hash } = window.location;
  const answer = (await postAuth("/sign-in/social", {
    provider: "oidc",
    callbackURL: pathname + search + hash,
    errorCallbackURL: "/sign-in",
    additionalParams: { prompt: "login", max_age: "0" },
  })) as { url?: string } | null;
  if (answer?.url) window.location.assign(answer.url);
}

/** Leave other browsers alone and send the ID token in the form body only. */
export function finishSignOut(data: unknown) {
  const parsed = nativeLogoutSchema.safeParse(data);
  if (!parsed.success) {
    const incomplete = typeof data === "object" && data && "native" in data && data.native;
    window.location.assign(incomplete ? "/sign-in?error=logout" : "/sign-in");
    return;
  }
  const { url, ...parameters } = parsed.data;
  const form = document.createElement("form");
  form.method = "post";
  form.action = url;
  for (const [name, value] of Object.entries(parameters)) {
    const field = document.createElement("input");
    field.type = "hidden";
    field.name = name;
    field.value = value;
    form.append(field);
  }
  document.body.append(form);
  form.submit();
}
