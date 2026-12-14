import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { DismissEmail } from "@hub/shared/api/overview";
import { getDb } from "../../db/client";
import { conflict } from "../../http/errors";
import { connections } from "./schema";
import { updateDetails, type StoredConnection } from "./store";

// Keep only a per-connection hash and the time of the last message dismissed.
const dismissals = z.record(z.string(), z.number()).catch({});
const threadKey = (connection: StoredConnection, threadId: string) =>
  createHash("sha256").update(`${connection.id}:${threadId}`).digest("base64url");

export function dismissedBy(connection: StoredConnection) {
  const hidden = dismissals.parse(connection.details.dismissedThreads);
  return ({ threadId, receivedAt }: DismissEmail) =>
    (hidden[threadKey(connection, threadId)] ?? 0) >= Date.parse(receivedAt);
}

/** Two tabs can dismiss different conversations at once. Never hide a reply the person hasn't seen. */
export async function dismissEmail(userId: string, { threadId, receivedAt }: DismissEmail) {
  await getDb().transaction(async (tx) => {
    const [connection] = await tx
      .select()
      .from(connections)
      .where(and(eq(connections.userId, userId), eq(connections.provider, "google")))
      .for("update");
    if (!connection) throw conflict("Connect Google first.");
    const hidden = dismissals.parse(connection.details.dismissedThreads);
    const key = threadKey(connection, threadId);
    const now = Date.now();
    hidden[key] = Math.max(hidden[key] ?? 0, Math.min(Date.parse(receivedAt), now));
    // Gmail only returns the last day's mail. Bound the size even for arbitrary input.
    const recent = Object.entries(hidden)
      .filter(([, through]) => through >= now - 86_400_000)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 500);
    await updateDetails(tx, connection.id, {
      ...connection.details,
      dismissedThreads: Object.fromEntries(recent),
    });
  });
}
