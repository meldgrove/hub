import { nativeLogoutSchema } from "@hub/shared/api/users";

/** Loads the page again for whoever is signed in now. Nothing in the page's memory stays. */
export const startOver = () => window.location.reload();

/**
 * Ends the session at the server; what it answers is for `finishSignOut`.
 * Without the sign-in library: its file may be gone after an update, and
 * signing out must always work.
 */
export async function endSession(): Promise<unknown> {
  const response = await fetch("/api/auth/sign-out", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ disableRedirect: true }),
  });
  return response.ok ? response.json() : null;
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
