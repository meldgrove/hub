import { z } from "zod";
import { crmFollowUps, type CrmFollowUpChange, crmQuery, type CrmResults } from "@hub/shared/api/crm";
import { AppError } from "../../http/errors";
import { logger } from "../../logger";
import { redirectUri } from "./store";

const CLIENT = "meldgrove-hub";
export const SCOPE = "contacts:lookup";
export const COMBINED = "contacts:lookup follow-ups:manage";
const tokenSchema = z.object({
  token_type: z.literal("Bearer"),
  scope: z.enum([SCOPE, COMBINED]),
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  account: z.object({ id: z.guid(), name: z.string().trim().min(1).max(500) }),
});
const resultSchema = z.object({
  contacts: z.array(z.object({ id: z.guid(), name: z.string().trim().min(1).max(1000) })).max(10),
});
export type Issued = z.infer<typeof tokenSchema> & { expiresAt: number };

export function authorizationUrl(origin: string, state: string, challenge: string, scope: string) {
  const url = new URL("/oauth/hub/authorize", origin);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT,
    redirect_uri: redirectUri("crm"),
    state,
    scope,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return url.href;
}

export const reconnect = () => new AppError(409, "crm_reconnect", "Connect your CRM account again");
export const unavailable = () => new AppError(503, "crm_unavailable", "CRM is temporarily unavailable");

/** Keep provider errors, response text and request parameters out of reports and logs. */
async function send<T>(origin: string, path: string, init: RequestInit, parse: (r: Response) => Promise<T>) {
  try {
    const response = await fetch(new URL(path, origin), { ...init, redirect: "error", cache: "no-store" });
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after"));
      const retryAfter = Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 60;
      throw new AppError(
        429,
        "crm_rate_limit",
        `Wait ${retryAfter} seconds before searching again`,
        undefined,
        { retryAfter },
      );
    }
    if (response.status === 401) throw reconnect();
    if (
      path === "/api/v1/hub/follow-ups" &&
      init.method === "POST" &&
      [403, 404, 409].includes(response.status)
    )
      throw new AppError(409, "crm_changed", "The follow-up or your access changed.");
    if (response.status === 403) throw new AppError(403, "crm_denied", "CRM refused access");
    if (response.status === 400 && path === "/oauth/hub/token") throw reconnect();
    if (!response.ok) throw unavailable();
    return await parse(response);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw unavailable();
  }
}

export function issue(
  origin: string,
  grant: { code: string; verifier: string } | { refresh: string },
  signal: AbortSignal,
) {
  const fields: Record<string, string> =
    "code" in grant
      ? {
          client_id: CLIENT,
          grant_type: "authorization_code",
          code: grant.code,
          code_verifier: grant.verifier,
          redirect_uri: redirectUri("crm"),
        }
      : { client_id: CLIENT, grant_type: "refresh_token", refresh_token: grant.refresh };
  return send(
    origin,
    "/oauth/hub/token",
    { method: "POST", body: new URLSearchParams(fields), signal },
    async (response) => {
      const tokens = tokenSchema.parse(await response.json());
      return { ...tokens, expiresAt: Date.now() + tokens.expires_in * 1000 };
    },
  );
}

export async function revoke(origin: string, token: string) {
  try {
    await send(
      origin,
      "/oauth/hub/revoke",
      {
        method: "POST",
        body: new URLSearchParams({ client_id: CLIENT, token }),
        signal: AbortSignal.timeout(2000),
      },
      async (response) => {
        await response.body?.cancel();
      },
    );
  } catch {
    logger.warn({ provider: "crm" }, "CRM revocation failed after local disconnect");
  }
}

/** An access check never sends a name or reads contacts. */
export async function lookup(
  origin: string,
  token: string,
  query: string | null,
  signal: AbortSignal,
): Promise<CrmResults> {
  const authorization = "Bearer " + token;
  if (query === null) {
    return send(
      origin,
      "/api/v1/hub/contacts/access",
      { headers: { authorization }, signal },
      async (response) => {
        if (response.status !== 204) throw unavailable();
        return { contacts: [] };
      },
    );
  }
  return send(
    origin,
    "/api/v1/hub/contacts/search",
    {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify({ query: crmQuery.parse(query) }),
      signal,
    },
    async (response) => {
      const { contacts } = resultSchema.parse(await response.json());
      return {
        contacts: contacts.map(({ id, name }) => ({ name, url: new URL("/contacts/" + id, origin).href })),
      };
    },
  );
}

export function listFollowUps(origin: string, token: string, signal: AbortSignal) {
  return send(
    origin,
    "/api/v1/hub/follow-ups",
    { headers: { authorization: "Bearer " + token }, signal },
    async (response) => crmFollowUps.parse(await response.json()),
  );
}

export function changeFollowUp(
  origin: string,
  token: string,
  signal: AbortSignal,
  change: CrmFollowUpChange,
) {
  return send(
    origin,
    "/api/v1/hub/follow-ups",
    {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      signal,
      body: JSON.stringify(change),
    },
    async (response) => {
      z.object({ ok: z.literal(true) }).parse(await response.json());
    },
  );
}
