import { setTimeout as delay } from "node:timers/promises";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "../../core/crypto";
import { getDb } from "../../db/client";
import { logger } from "../../logger";
import type { TokenSet } from "./http";
import { connections } from "./schema";

type StoredConnection = typeof connections.$inferSelect;

/** Longest time one token exchange may take. */
export const EXCHANGE_TIMEOUT_MS = 10_000;
/** A process that dies during an exchange keeps the others waiting this long. */
const LEASE_SECONDS = 15;
const POLL_MS = 200;
/** After a failed exchange, waiting and new requests get the same error for a moment. */
const PAUSE_MS = 5_000;

/** What differs between the providers. `exchange` must end within `EXCHANGE_TIMEOUT_MS`. */
export type Rotation = {
  expired: (row: StoredConnection) => boolean;
  exchange: (row: StoredConnection, refreshToken: string) => Promise<TokenSet>;
  /** Ends tokens nobody can use any more: the person disconnected during the exchange. */
  discard: (tokens: TokenSet) => Promise<unknown>;
  /** The person has to connect again. */
  ended: () => Error;
  /** Another process has not finished its exchange in time. */
  unavailable: () => Error;
};

/**
 * Marks that the person has to connect again, after the provider refused
 * `token`. Not when another one is stored by now: the person has just
 * connected again, or another request got a new one.
 */
export async function markReconnect(id: string, token: string) {
  const db = getDb();
  const [row] = await db
    .select({ accessToken: connections.accessToken })
    .from(connections)
    .where(eq(connections.id, id));
  if (!row || decryptSecret(row.accessToken) !== token) return;
  await db
    .update(connections)
    .set({ status: "reconnect", updatedAt: sql`now()` })
    .where(and(eq(connections.id, id), eq(connections.accessToken, row.accessToken)));
}

/** The exchange of each connection that runs in this process, or just failed. */
const running = new Map<string, Promise<string>>();

/**
 * A new access token, unless another request got one since `rejected` was
 * used. A refresh token is only used once at a time: requests of this process
 * share one exchange, and `refreshing_until` keeps other processes waiting.
 * No database connection is held while the provider answers, so a provider
 * that hangs cannot use up the pool.
 *
 * The exchange does not depend on the request that started it. Providers
 * replace the refresh token: an answer nobody stores would end the connection.
 */
export async function renewToken(id: string, rejected: string | null, rotation: Rotation): Promise<string> {
  for (let shared = running.get(id); shared; shared = running.get(id)) {
    const token = await shared;
    if (token !== rejected) return token;
  }
  const attempt = renew(id, rejected, rotation);
  running.set(id, attempt);
  attempt.then(
    () => running.delete(id),
    () => setTimeout(() => running.delete(id), PAUSE_MS).unref(),
  );
  return attempt;
}

async function renew(id: string, rejected: string | null, rotation: Rotation): Promise<string> {
  const waitUntil = Date.now() + LEASE_SECONDS * 1000;
  for (;;) {
    const claim = await claimExchange(id, rejected, rotation);
    if (claim.state === "current") return claim.token;
    if (claim.state === "claimed") {
      const token = await exchange(claim.row, claim.refreshToken, rotation);
      if (token !== null) return token;
      // Connected again or disconnected meanwhile: look at what is stored now.
      rejected = null;
      continue;
    }
    if (Date.now() >= waitUntil) throw rotation.unavailable();
    await delay(POLL_MS);
  }
}

type Claim =
  | { state: "current"; token: string }
  | { state: "claimed"; row: StoredConnection; refreshToken: string }
  | { state: "busy" };

/** Decides under a short row lock who asks the provider. */
async function claimExchange(id: string, rejected: string | null, rotation: Rotation): Promise<Claim> {
  return getDb().transaction(async (tx): Promise<Claim> => {
    const [row] = await tx
      .select({
        ...getTableColumns(connections),
        busy: sql<boolean>`coalesce(${connections.refreshingUntil} > now(), false)`,
      })
      .from(connections)
      .where(eq(connections.id, id))
      .for("update");
    if (!row || row.status !== "active") throw rotation.ended();
    const token = decryptSecret(row.accessToken);
    if (token !== rejected && !rotation.expired(row)) return { state: "current", token };
    if (!row.refreshToken) throw rotation.ended();
    if (row.busy) return { state: "busy" };
    await tx
      .update(connections)
      .set({ refreshingUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})` })
      .where(eq(connections.id, id));
    return { state: "claimed", row, refreshToken: decryptSecret(row.refreshToken) };
  });
}

/** Asks the provider and stores the answer. Null when the connection it belongs to is gone. */
async function exchange(
  row: StoredConnection,
  refreshToken: string,
  rotation: Rotation,
): Promise<string | null> {
  const db = getDb();
  // The stored text is new with every save, so it names exactly this token.
  const unchanged = and(eq(connections.id, row.id), eq(connections.refreshToken, row.refreshToken!));
  let tokens: TokenSet;
  try {
    tokens = await rotation.exchange(row, refreshToken);
  } catch (error) {
    const released = await db
      .update(connections)
      .set({ refreshingUntil: null })
      .where(unchanged)
      .returning({ id: connections.id })
      .catch((cause: unknown) => logger.warn({ err: cause }, "releasing a token refresh failed"));
    // The end of a replaced token says nothing about the connection stored now.
    if (released?.length === 0) return null;
    throw error;
  }
  const [saved] = await db
    .update(connections)
    .set({
      accessToken: encryptSecret(tokens.accessToken),
      refreshToken: tokens.refreshToken ? encryptSecret(tokens.refreshToken) : row.refreshToken,
      accessTokenExpiresAt: tokens.expiresAt,
      ...(tokens.scopes.length > 0 ? { scopes: tokens.scopes.join(" ") } : {}),
      refreshingUntil: null,
      updatedAt: sql`now()`,
    })
    .where(unchanged)
    .returning({ id: connections.id });
  if (saved) return tokens.accessToken;
  const [replaced] = await db
    .select({ id: connections.id })
    .from(connections)
    .where(eq(connections.id, row.id));
  // Connected again keeps the row: ending the old tokens could end the new access too.
  if (!replaced) {
    await rotation
      .discard(tokens)
      .catch((error: unknown) =>
        logger.warn({ err: error, provider: row.provider }, "revoking a connection failed"),
      );
  }
  return null;
}
