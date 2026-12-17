import { eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { config } from "../config";
import { getSetting, putSetting } from "../core/settings";
import type { Db } from "../db/client";
import { settings, users } from "../db/schema";
import { AUTHORITY, PILOT_ROSTER, requireAuthority } from "./access";
import { assignLocal } from "./local";
import { bundledRevision, individualRevision } from "./native";

const roster = z.strictObject({
  issuer: z.string(),
  subjects: z.record(z.string().regex(/^\d{1,32}$/), individualRevision),
});

const bundledRoster = roster.extend({
  subjects: z.record(z.string().regex(/^\d{1,32}$/), bundledRevision),
});
const rosterSchema = () => (config().IAM_BUNDLED ? bundledRoster : roster);

/** Both the worker and the offline transfer require a fresh, issuer-bound response. */
export async function readRoster() {
  const { IAM_PILOT_TOKEN, IAM_ZITADEL_TOKEN, IAM_BUNDLED, IAM_ORIGIN, OIDC_ISSUER } = config();
  const token = IAM_BUNDLED ? IAM_ZITADEL_TOKEN : IAM_PILOT_TOKEN;
  if (!token) throw new Error("IAM access check unavailable");
  const path = IAM_BUNDLED ? "/api/v1/bundled/roster" : "/pilot/access";
  const response = await fetch(IAM_ORIGIN + path, {
    method: "POST",
    headers: { authorization: "Bearer " + token },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error("IAM access check unavailable");
  const result = rosterSchema().safeParse(await response.json().catch(() => null));
  if (!result.success || result.data.issuer !== OIDC_ISSUER) throw new Error("Invalid IAM access response");
  return result.data;
}

/** IAM can withdraw a local assignment, never grant one. */
export async function refreshPilot(db: Db) {
  if (!config().IAM_BUNDLED && !config().IAM_PILOT_TOKEN) return;
  await db.transaction(async (tx) => {
    // At most one poll in flight. Date the result from BEFORE the read, never from delivery.
    const [lock] = await tx
      .select({ held: sql<boolean>`pg_try_advisory_xact_lock(hashtext('hub.iam_pilot'))` })
      .from(settings)
      .where(eq(settings.key, AUTHORITY));
    if (!lock?.held) return;
    const rosterNow = await readRoster();
    // Serialize the new roster with sign-in and local assignments.
    await tx.select().from(settings).where(eq(settings.key, AUTHORITY)).for("update");
    await requireAuthority(tx);
    const previous = rosterSchema().safeParse(await getSetting(tx, PILOT_ROSTER));
    const people = await tx
      .select({ id: users.id, sub: users.directoryId })
      .from(users)
      .where(isNotNull(users.role));
    for (const { id, sub } of people) {
      // A changed generation detects disable + re-enable between two reads.
      if (
        sub &&
        (!previous.success ||
          !rosterNow.subjects[sub] ||
          previous.data.subjects[sub] !== rosterNow.subjects[sub])
      )
        await assignLocal(tx, null, id, { subject: sub, role: null, teams: [] });
    }
    await putSetting(tx, PILOT_ROSTER, rosterNow);
  });
}
