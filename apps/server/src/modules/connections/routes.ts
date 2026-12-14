import { createHash, randomBytes } from "node:crypto";
import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
import { dismissEmailSchema } from "@hub/shared/api/overview";
import {
  PROVIDERS,
  providerSchema,
  type ConnectionList,
  type ConnectResult,
  type ConnectStart,
  type Provider,
} from "@hub/shared/api/connections";
import { decryptSecret, encryptSecret } from "../../core/crypto";
import { getDb } from "../../db/client";
import { accountStatus } from "./crm-account";
import crmRoutes from "./crm-routes";
import { connectionRequests } from "./schema";
import type { AppEnv } from "../../http/env";
import { conflict, notFound } from "../../http/errors";
import { jsonBody, requireFreshVerification, requireUser } from "../../http/middleware";
import { logger } from "../../logger";
import { googleAuthorizeUrl, googleExchange, missingGooglePermissions } from "./google";
import { ProviderAccessError, ProviderError } from "./http";
import { notionAuthorizeUrl, notionExchange } from "./notion";
import {
  listConnections,
  providerAvailable,
  redirectUri,
  removeConnection,
  removeExpiredRequests,
  saveConnection,
} from "./store";
import { prepFor } from "./prep";
import { dismissEmail } from "./dismissals";
import { calendarEventOf, emailsOf, inboxRevision, meetingsOf, tasksOf } from "./sources";

const router = new Hono<AppEnv>();
router.route("/connections/crm", crmRoutes);

/** How long a person has to grant access after they clicked Connect. */
const REQUEST_MINUTES = 10;

const base64url = (bytes: Buffer) => bytes.toString("base64url");

function providerParam(c: Context<AppEnv>): Provider {
  const parsed = providerSchema.safeParse(c.req.param("provider"));
  if (!parsed.success) throw notFound();
  return parsed.data;
}

/** The person's accounts, and which ones the installation offers. */
router.get("/connections", async (c) => {
  const principal = requireUser(c);
  const rows = await listConnections(getDb(), principal.id);
  c.header("Cache-Control", "private, no-store");
  const body: ConnectionList = {
    crm: await accountStatus(
      principal,
      rows.find((r) => r.provider === "crm"),
    ),
    items: PROVIDERS.map((provider) => {
      const row = rows.find((candidate) => candidate.provider === provider);
      return {
        provider,
        available: providerAvailable(provider),
        status: row ? (row.status === "active" ? "connected" : "reconnect") : null,
        account: row?.accountName ?? null,
        missing: row && provider === "google" ? missingGooglePermissions(row.scopes.split(" ")) : [],
        connectedAt: row?.createdAt.toISOString() ?? null,
      };
    }),
  };
  return c.json(body);
});

/** Starts connecting an account: the address of the provider's consent page. */
router.post("/connections/:provider/start", async (c) => {
  const principal = requireUser(c);
  requireFreshVerification(principal);
  const provider = providerParam(c);
  if (!providerAvailable(provider)) throw conflict("This installation has not set this up.", "not_available");
  const db = getDb();
  await removeExpiredRequests(db);
  const state = base64url(randomBytes(32));
  const verifier = base64url(randomBytes(32));
  await db.insert(connectionRequests).values({
    state,
    userId: principal.id,
    provider,
    codeVerifier: provider === "google" ? encryptSecret(verifier) : null,
    expiresAt: new Date(Date.now() + REQUEST_MINUTES * 60_000),
  });
  const url =
    provider === "google"
      ? googleAuthorizeUrl({
          state,
          codeChallenge: base64url(createHash("sha256").update(verifier).digest()),
          redirectUri: redirectUri(provider),
          loginHint: principal.email,
        })
      : notionAuthorizeUrl({ state, redirectUri: redirectUri(provider) });
  const body: ConnectStart = { url };
  return c.json(body);
});

/**
 * The provider sends the person back here. Only the person who started the
 * attempt can finish it, once, within ten minutes. Ends on My settings.
 */
router.get("/connections/:provider/callback", async (c) => {
  const provider = providerParam(c);
  const principal = c.get("principal");
  const done = (result: ConnectResult) => c.redirect(`/settings?provider=${provider}&connection=${result}`);
  if (!principal) return c.redirect("/");
  const state = c.req.query("state");
  if (!state) return done("failed");
  const [request] = await getDb()
    .delete(connectionRequests)
    .where(and(eq(connectionRequests.state, state), eq(connectionRequests.provider, provider)))
    .returning();
  if (!request || request.userId !== principal.id || request.expiresAt.getTime() < Date.now()) {
    logger.warn({ userId: principal.id, provider }, "connection attempt not found or expired");
    return done("failed");
  }
  // The person declined, or closed the consent page.
  if (c.req.query("error")) return done("cancelled");
  const code = c.req.query("code");
  if (!code || !providerAvailable(provider)) return done("failed");
  try {
    if (provider === "google") {
      const account = await googleExchange(
        code,
        decryptSecret(request.codeVerifier ?? ""),
        redirectUri(provider),
      );
      await saveConnection(getDb(), { userId: principal.id, provider, ...account, tokens: account });
    } else {
      const account = await notionExchange(code, redirectUri(provider));
      await saveConnection(getDb(), {
        userId: principal.id,
        provider,
        accountId: account.accountId,
        accountName: account.accountName,
        tokens: account,
        details: { workspaceId: account.workspaceId, taskSources: [] },
      });
    }
  } catch (error) {
    if (!(error instanceof ProviderError || error instanceof ProviderAccessError)) throw error;
    logger.warn({ err: error, userId: principal.id, provider }, "connecting an account failed");
    return done("failed");
  }
  logger.info({ userId: principal.id, provider }, "account connected");
  return done("connected");
});

/** Disconnects the account and ends the Hub's access where the provider allows it. */
router.delete("/connections/:provider", async (c) => {
  const principal = requireUser(c);
  const provider = providerParam(c);
  if (!(await removeConnection(getDb(), principal.id, provider))) throw notFound();
  logger.info({ userId: principal.id, provider }, "account disconnected");
  return c.body(null, 204);
});

/** The person's day from their own accounts. Hub keeps no message or meeting content here. */
router.get("/overview/meetings", async (c) => {
  const principal = requireUser(c);
  return c.json(await meetingsOf(principal));
});

/** Google's event IDs: letters, digits and `_` (an instance of a series). */
const EVENT_ID = /^[A-Za-z0-9_-]{1,1024}$/;

/** What the Hub has ready for one of the person's meetings ("Prepared for you"). */
router.get("/overview/meetings/:id/prep", async (c) => {
  const principal = requireUser(c);
  const id = c.req.param("id");
  if (!EVENT_ID.test(id)) throw notFound("This meeting does not exist");
  const { found } = await calendarEventOf(principal, id);
  if (!found || found.event.response === "declined") throw notFound("This meeting cannot be read");
  return c.json(await prepFor(principal.id, found.event, found.description, c.req.raw.signal));
});

router.get("/overview/emails", async (c) => {
  const principal = requireUser(c);
  return c.json(await emailsOf(principal));
});

router.get("/overview/emails/revision", async (c) => {
  const principal = requireUser(c);
  c.header("Cache-Control", "private, no-store");
  return c.json(await inboxRevision(principal));
});

router.post("/overview/emails/dismiss", async (c) => {
  const principal = requireUser(c);
  await dismissEmail(principal.id, await jsonBody(c, dismissEmailSchema));
  return c.body(null, 204);
});

router.get("/overview/tasks", async (c) => {
  const principal = requireUser(c);
  return c.json(await tasksOf(principal));
});

export default router;
