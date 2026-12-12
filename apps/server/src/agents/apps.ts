import { and, desc, eq, isNull } from "drizzle-orm";
import type { ConnectedApp } from "@hub/shared/api/agents";
import { iso, isoRequired } from "../core/iso";
import type { Db } from "../db/client";
import { oauthClients, oauthGrants } from "../db/schema";
import { notFound } from "../http/errors";
import { logger } from "../logger";
import { revokeGrantTokens } from "./oauth/flow";

/** The apps a person connected and has not disconnected, newest first. */
export async function connectedApps(db: Db, userId: string, crmBinding?: string): Promise<ConnectedApp[]> {
  const rows = await db
    .select({ grant: oauthGrants, client: oauthClients })
    .from(oauthGrants)
    .innerJoin(oauthClients, eq(oauthClients.id, oauthGrants.clientId))
    .where(and(eq(oauthGrants.userId, userId), isNull(oauthGrants.revokedAt)))
    .orderBy(desc(oauthGrants.createdAt));
  return rows.map(({ grant, client }) => ({
    id: grant.id,
    crm: crmBinding && crmBinding === grant.crmBinding ? true : undefined,
    name: client.name,
    clientHost: client.registration === "metadata_document" ? new URL(client.clientId).host : null,
    connectedAt: isoRequired(grant.createdAt),
    lastUsedAt: iso(grant.lastUsedAt),
  }));
}

/** Disconnects one of the person's apps: its consent and every token end at once. */
export async function disconnectApp(db: Db, userId: string, grantId: string) {
  await db.transaction(async (tx) => {
    const [grant] = await tx
      .select({ id: oauthGrants.id })
      .from(oauthGrants)
      .where(and(eq(oauthGrants.id, grantId), eq(oauthGrants.userId, userId), isNull(oauthGrants.revokedAt)))
      .for("update");
    if (!grant) throw notFound("This app is not connected");
    await revokeGrantTokens(tx, grant.id, { grant: true });
  });
  logger.info({ grantId }, "connected app disconnected");
}
