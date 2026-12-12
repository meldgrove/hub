import { and, eq, exists, inArray, lt, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { Provider } from "@hub/shared/api/connections";
import { config } from "../../config";
import { decryptSecret, encryptSecret } from "../../core/crypto";
import { getDb, type DbOrTx } from "../../db/client";
import { connectionRequests, connections } from "./schema";
import { logger } from "../../logger";
import { googleRefresh, googleRevoke } from "./google";
import { ProviderAccessError, type TokenSet } from "./http";
import { notionRefresh, notionRevoke } from "./notion";

export type StoredConnection = typeof connections.$inferSelect;

/** The installation has a client for the provider. */
export function providerAvailable(provider: Provider): boolean {
  const value = config();
  return provider === "google"
    ? Boolean(value.GOOGLE_CLIENT_ID && value.GOOGLE_CLIENT_SECRET)
    : Boolean(value.NOTION_CLIENT_ID && value.NOTION_CLIENT_SECRET);
}

/** Where the provider sends the person back after they granted access. */
export function redirectUri(provider: Provider | "crm"): string {
  return `${config().APP_URL}/api/v1/connections/${provider}/callback`;
}

export async function getConnection(db: DbOrTx, userId: string, provider: Provider | "crm") {
  const [row] = await db
    .select()
    .from(connections)
    .where(and(eq(connections.userId, userId), eq(connections.provider, provider)));
  return row;
}

/** Only accounts used in the brief can start one. */
export async function hasActiveConnection(db: DbOrTx, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: connections.id })
    .from(connections)
    .where(
      and(
        eq(connections.userId, userId),
        eq(connections.status, "active"),
        inArray(connections.provider, ["google", "notion"]),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** A condition for queries of other modules: the person in `userId` has an account that can be read. */
export function withActiveConnection(db: DbOrTx, userId: AnyColumn): SQL {
  return exists(
    db
      .select({ id: connections.id })
      .from(connections)
      .where(
        and(
          eq(connections.userId, userId),
          eq(connections.status, "active"),
          inArray(connections.provider, ["google", "notion"]),
        ),
      ),
  );
}

export async function listConnections(db: DbOrTx, userId: string) {
  return db.select().from(connections).where(eq(connections.userId, userId));
}

/** Stores (or replaces) the person's account at a provider. */
export async function saveConnection(
  db: DbOrTx,
  input: {
    userId: string;
    provider: Provider | "crm";
    accountId: string;
    accountName: string;
    tokens: TokenSet;
    details?: Record<string, unknown>;
  },
) {
  const values = {
    accountId: input.accountId,
    accountName: input.accountName,
    accessToken: encryptSecret(input.tokens.accessToken),
    refreshToken: input.tokens.refreshToken ? encryptSecret(input.tokens.refreshToken) : null,
    accessTokenExpiresAt: input.tokens.expiresAt,
    scopes: input.tokens.scopes.join(" "),
    status: "active",
    details: input.details ?? {},
  };
  await db
    .insert(connections)
    .values({ userId: input.userId, provider: input.provider, ...values })
    .onConflictDoUpdate({
      target: [connections.userId, connections.provider],
      set: { ...values, createdAt: sql`now()`, updatedAt: sql`now()` },
    });
}

/** Removes the person's account and ends the Hub's access at the provider where it can. */
export async function removeConnection(db: DbOrTx, userId: string, provider: Provider): Promise<boolean> {
  const [row] = await db
    .delete(connections)
    .where(and(eq(connections.userId, userId), eq(connections.provider, provider)))
    .returning();
  if (!row) return false;
  // Google: revoking the refresh token also ends its access tokens.
  const revoke =
    provider === "google"
      ? googleRevoke(decryptSecret(row.refreshToken ?? row.accessToken))
      : notionRevoke(decryptSecret(row.accessToken));
  await revoke.catch((error: unknown) =>
    logger.warn({ err: error, provider }, "revoking a connection failed"),
  );
  return true;
}

export async function updateDetails(db: DbOrTx, id: string, details: Record<string, unknown>) {
  await db
    .update(connections)
    .set({ details, updatedAt: sql`now()` })
    .where(eq(connections.id, id));
}

async function markReconnect(db: DbOrTx, id: string) {
  await db
    .update(connections)
    .set({ status: "reconnect", updatedAt: sql`now()` })
    .where(eq(connections.id, id));
}

const REFRESH = { google: googleRefresh, notion: notionRefresh } satisfies Record<
  Provider,
  (refreshToken: string) => Promise<TokenSet>
>;

/** Tokens count as expired a minute early. */
const expired = (row: StoredConnection) =>
  row.accessTokenExpiresAt !== null && row.accessTokenExpiresAt.getTime() < Date.now() + 60_000;

/**
 * A new access token, unless another request got one since `rejected` was
 * used. Locks the row, so a refresh token is only used once at a time.
 */
async function refreshed(row: StoredConnection, rejected: string | null): Promise<string> {
  return getDb().transaction(async (tx) => {
    const [current] = await tx.select().from(connections).where(eq(connections.id, row.id)).for("update");
    if (!current || current.status !== "active") throw new ProviderAccessError(row.provider as Provider);
    const token = decryptSecret(current.accessToken);
    if (token !== rejected && !expired(current)) return token;
    if (!current.refreshToken) throw new ProviderAccessError(row.provider as Provider);
    const tokens = await REFRESH[row.provider as Provider](decryptSecret(current.refreshToken));
    await tx
      .update(connections)
      .set({
        accessToken: encryptSecret(tokens.accessToken),
        refreshToken: tokens.refreshToken ? encryptSecret(tokens.refreshToken) : current.refreshToken,
        accessTokenExpiresAt: tokens.expiresAt,
        ...(tokens.scopes.length > 0 ? { scopes: tokens.scopes.join(" ") } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(connections.id, row.id));
    return tokens.accessToken;
  });
}

/**
 * Calls the provider with the person's access token: refreshes it first when
 * it has expired, and once more when the provider rejects it. When the
 * provider no longer accepts the connection, marks it for reconnecting and
 * throws `ProviderAccessError`.
 */
export async function withAccessToken<T>(
  row: StoredConnection,
  call: (token: string) => Promise<T>,
): Promise<T> {
  const provider = row.provider as Provider;
  if (row.status !== "active") throw new ProviderAccessError(provider);
  try {
    let token = expired(row) ? await refreshed(row, null) : decryptSecret(row.accessToken);
    try {
      return await call(token);
    } catch (error) {
      if (!(error instanceof ProviderAccessError)) throw error;
      token = await refreshed(row, token);
      return await call(token);
    }
  } catch (error) {
    if (error instanceof ProviderAccessError) {
      await markReconnect(getDb(), row.id);
      logger.info({ userId: row.userId, provider }, "connection needs reconnecting");
    }
    throw error;
  }
}

/** Removes connection attempts that were never finished. */
export async function removeExpiredRequests(db: DbOrTx) {
  await db.delete(connectionRequests).where(lt(connectionRequests.expiresAt, new Date()));
}
