import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { ROLES } from "@hub/shared/roles";
import { config } from "../config";
import type { Db, DbOrTx, Tx } from "../db/client";
import {
  credentials,
  nativeLogouts,
  oauthGrants,
  oauthRequests,
  sessions,
  settings,
  users,
} from "../db/schema";
import { conflict } from "../http/errors";

export const AUTHORITY = "staff_authority";

/** An OIDC subject is unique only within its issuer. A source change also needs review. */
export function configuredAuthority() {
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: client, DIRECTORY: mode } = config();
  return {
    issuer,
    client,
    mode: config().IAM_NATIVE ? "native" : mode,
    ...(config().IAM_BUNDLED && { bundled: config().IAM_ORIGIN, app: config().APP_URL }),
    ...(config().IAM_PILOT_TOKEN && { pilot: config().IAM_ORIGIN }),
  };
}

export function configuredSource() {
  switch (config().DIRECTORY) {
    case "keycloak":
      return "directory";
    case "oidc":
      return "sign_in";
    case "local":
      return "local";
  }
}

/** Only an empty installation can accept its initial configuration without a mapping. */
export async function prepareDirectory(db: Db) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hub.directory_sync'))`);
    const [existing] = await tx.select({ id: users.id }).from(users).limit(1);
    if (!existing) {
      await tx
        .insert(settings)
        .values({ key: AUTHORITY, value: configuredAuthority() })
        .onConflictDoNothing();
    }
    await requireAuthority(tx);
  });
}

function pinned() {
  return and(eq(settings.key, AUTHORITY), eq(settings.value, configuredAuthority()));
}

/** The caller holds this shared lock through sign-in, sync or assignment. */
export async function requireAuthority(tx: Tx) {
  const [authority] = await tx.select({ key: settings.key }).from(settings).where(pinned()).for("share");
  if (!authority && config().IAM_BUNDLED)
    throw conflict(
      "Bundled IAM requires a fresh installation or a reviewed external copy with people bundle. Check the original hosts and client.",
    );
  if (!authority && config().IAM_NATIVE)
    throw conflict("IAM native sign-in requires a fresh installation with its original issuer and client");
  if (!authority)
    throw conflict("Review and apply the staff identity mapping with people map before starting Hub");
}

/** The time that the syncs themselves and the second attempt after a failed one may take. */
const SYNC_MARGIN_SECONDS = 5 * 60;

/** Maximum age of a successful directory check. Keycloak may miss one scheduled sync. */
export function roleMaxAgeSeconds() {
  if (config().iamSessions) return 15 * 60;
  const { DIRECTORY, DIRECTORY_SYNC_MINUTES } = config();
  return DIRECTORY === "keycloak" ? 2 * DIRECTORY_SYNC_MINUTES * 60 + SYNC_MARGIN_SECONDS : 7 * 24 * 60 * 60;
}

/** Whether the Hub renews an old check by itself. Otherwise the person must sign in again. */
export const renewsChecks = () => config().iamSessions || config().DIRECTORY === "keycloak";

export const PILOT_ROSTER = "iam_pilot_roster";

/** The worker read IAM's roster within the last 15 minutes. */
function rosterFresh() {
  return sql`${settings.updatedAt} <= statement_timestamp()
    and ${settings.updatedAt} > statement_timestamp() - interval '15 minutes'`;
}

// Independent of the last OIDC sign-in. A new session cannot refresh IAM's decision.
export function rosterAccess(
  subject: string | typeof users.directoryId,
  revision?: string | typeof users.nativeRights,
  { anyAge = false } = {},
) {
  if (!config().IAM_PILOT_TOKEN && !config().IAM_BUNDLED) return undefined;
  const listed =
    revision === undefined
      ? sql`(${settings.value} -> 'subjects') ? ${subject}::text`
      : sql`(${settings.value} -> 'subjects' ->> ${subject}::text) = ${revision}`;
  return sql`exists (select 1 from ${settings} where ${settings.key} = ${PILOT_ROSTER}
    and ${anyAge ? sql`true` : rosterFresh()}
    and ${settings.value} ->> 'issuer' = ${config().OIDC_ISSUER}
    and ${listed})`;
}

/**
 * The person is assigned, however old the check of that is. Only `native.ts` asks this, to check
 * again; every other access path uses `currentStaff`, or `standing` to tell an old check apart.
 * With bundled IAM, an old roster does not end the assignment: it makes the check old (`freshRole`).
 */
export function assignedStaff() {
  const bundled = config().IAM_BUNDLED;
  return and(
    sql`exists (select 1 from ${settings} where ${pinned()})`,
    rosterAccess(users.directoryId, bundled ? users.nativeRights : undefined, { anyAge: bundled }),
    eq(users.staffDisabled, false),
    isNotNull(users.directoryId),
    eq(users.roleSource, configuredSource()),
    config().IAM_NATIVE
      ? and(isNotNull(users.nativeRights), sql`${users.role} = coalesce(${users.nativePrivilege}, 'member')`)
      : undefined,
    inArray(users.role, [...ROLES]),
  );
}

function freshRole(now: Date) {
  return and(
    gt(users.roleCheckedAt, new Date(now.getTime() - roleMaxAgeSeconds() * 1000)),
    config().IAM_BUNDLED
      ? sql`exists (select 1 from ${settings} where ${settings.key} = ${PILOT_ROSTER} and ${rosterFresh()})`
      : undefined,
  )!;
}

export function currentStaff(now = new Date()) {
  return and(assignedStaff(), freshRole(now));
}

/**
 * A person's access, for callers that answer differently when only the check of it is too old:
 * `current`, `old`, or null for nobody or no access. Never let someone in with `old`.
 */
export function standing(now = new Date()) {
  return sql<"current" | "old" | null>`case when ${assignedStaff()} then
    case when ${freshRole(now)} then 'current' else 'old' end end`;
}

// A signed logout can arrive after directory admission but before Better Auth
// inserts the session. Key by the subject and sid, even before a local user exists.
export function endedBrowserKey(
  sub: string | typeof users.directoryId,
  sid: string | typeof sessions.oidcSid,
) {
  return sql`'sid:' || jsonb_build_array(${sub}::text, ${sid}::text)::text`;
}

export function browserStillOpen(
  sub: string | typeof users.directoryId,
  sid: string | typeof sessions.oidcSid,
) {
  return sql`not exists (select 1 from ${nativeLogouts}
    where ${nativeLogouts.jti} = ${endedBrowserKey(sub, sid)}
    and ${nativeLogouts.expiresAt} > now())`;
}

/** Both interactive requests and session-bound connections check the live session row. */
export function currentStaffSession(now = new Date()) {
  return and(
    currentStaff(now),
    gt(sessions.expiresAt, now),
    config().iamSessions
      ? and(
          eq(sessions.nativeRights, users.nativeRights),
          isNotNull(sessions.oidcSid),
          browserStillOpen(users.directoryId, sessions.oidcSid),
          gt(sessions.nativeCheckedAt, new Date(now.getTime() - roleMaxAgeSeconds() * 1000)),
        )
      : config().DIRECTORY === "keycloak"
        ? undefined
        : gt(sessions.createdAt, new Date(now.getTime() - roleMaxAgeSeconds() * 1000)),
  );
}

type EndConnections = (tx: Tx, ids: string[]) => Promise<void>;
let endConnections: EndConnections | undefined;

/** The module registry supplies cleanup for personal grants owned by Connections. */
export function setStaffCleanup(cleanup: EndConnections) {
  endConnections = cleanup;
}

/** Never let a restored role revive an old session, OAuth code, app or refresh token. */
export async function revokeStaff(tx: Tx, ids: string[]) {
  if (!ids.length) return;
  await tx.delete(sessions).where(inArray(sessions.userId, ids));
  await tx.delete(oauthRequests).where(inArray(oauthRequests.userId, ids));
  await tx
    .update(credentials)
    .set({ revokedAt: sql`now()` })
    .where(and(inArray(credentials.userId, ids), isNull(credentials.revokedAt)));
  await tx
    .update(oauthGrants)
    .set({ revokedAt: sql`now()`, crmBinding: null })
    .where(and(inArray(oauthGrants.userId, ids), isNull(oauthGrants.revokedAt)));
  await endConnections?.(tx, ids);
}

export async function currentMember(db: DbOrTx, id: string) {
  const [person] = await db
    .select({ id: users.id, role: users.role, email: users.email })
    .from(users)
    .where(and(eq(users.id, id), currentStaff()));
  return person ?? null;
}
