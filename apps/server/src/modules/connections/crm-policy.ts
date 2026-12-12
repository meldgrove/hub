import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { crmPolicyInput, type CrmPolicy, type CrmPolicyInput } from "@hub/shared/api/crm";
import { agentAccess } from "../../agents/credentials";
import { config } from "../../config";
import { audit } from "../../core/audit";
import type { Command } from "../../core/modules";
import { getSetting, putSetting } from "../../core/settings";
import { getDb, type DbOrTx } from "../../db/client";
import { settings, users } from "../../db/schema";
import { badRequest, forbidden, parseWith } from "../../http/errors";
import type { StoredConnection } from "./store";

const KEY = "crm";
type Policy = CrmPolicy & { installation: string | null; aiVersion: string | null };

/** A change of either origin invalidates old approvals, even if an operator later switches back. */
export async function crmPolicy(db: DbOrTx): Promise<Policy> {
  const { CRM_ORIGIN: origin, APP_URL: hub } = config();
  const value = await getSetting(db, KEY);
  if (value && (value.origin !== origin || value.hub !== hub)) {
    await db.delete(settings).where(and(eq(settings.key, KEY), eq(settings.value, value)));
  } else if (origin && value && typeof value.installation === "string") {
    const aiVersion = typeof value.aiVersion === "string" ? value.aiVersion : null;
    return { origin, installation: value.installation, aiVersion, enabled: true, ai: !!aiVersion };
  }
  return { origin: origin ?? null, installation: null, aiVersion: null, enabled: false, ai: false };
}

export async function publicPolicy(): Promise<CrmPolicy> {
  const { origin, enabled, ai } = await crmPolicy(getDb());
  return { origin, enabled, ai };
}

/** Refuse stale directory roles for CRM even in sync mode. */
export async function currentMember(db: DbOrTx, id: string) {
  const [user] = await db
    .select({ role: users.role, roleCheckedAt: users.roleCheckedAt, email: users.email, id: users.id })
    .from(users)
    .where(eq(users.id, id));
  if (!user?.roleCheckedAt || agentAccess(user) !== "allowed") return null;
  const settings = config();
  if (
    settings.DIRECTORY === "keycloak" &&
    Date.now() - user.roleCheckedAt.getTime() > 2 * settings.DIRECTORY_SYNC_MINUTES * 60_000
  )
    return null;
  return user;
}

export async function saveCrmPolicy(userId: string, input: CrmPolicyInput) {
  const { enabled, ai } = parseWith(crmPolicyInput, input);
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hub:crm'))`);
    const admin = await currentMember(tx, userId);
    if (admin?.role !== "admin") throw forbidden("Sign in as a current admin");
    const current = await crmPolicy(tx);
    if (enabled && !current.origin) throw badRequest("Set CRM_ORIGIN first");
    if (current.enabled === enabled && current.ai === ai) return;
    // A new installation always requires personal consent again. Turning only AI off
    // leaves personal searches intact but invalidates even long-lived AI grants.
    await putSetting(tx, KEY, {
      origin: current.origin,
      hub: config().APP_URL,
      installation: enabled ? (current.installation ?? randomUUID()) : null,
      aiVersion: ai ? (current.aiVersion ?? randomUUID()) : null,
    });
    await audit(tx, admin, {
      action: "crm.policy",
      entityType: "settings",
      entityId: KEY,
      summary: `CRM lookup ${enabled ? "on" : "off"}, AI apps ${ai ? "on" : "off"}`,
    });
  });
  return publicPolicy();
}

export const crmCommand: Command = {
  name: "crm",
  usage: "<off|people|people-and-ai> --as <admin email>",
  summary: "Set who can request access to CRM contacts. Each person still grants access.",
  async run([mode, flag, email, ...extra], print) {
    if (
      !mode ||
      !["off", "people", "people-and-ai"].includes(mode) ||
      flag !== "--as" ||
      !email ||
      extra.length
    )
      throw badRequest(`Usage: connections crm ${this.usage}`);
    const [user] = await getDb()
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email.trim().toLowerCase()));
    if (!user) throw forbidden("Sign in as a current admin");
    const policy = await saveCrmPolicy(user.id, { enabled: mode !== "off", ai: mode === "people-and-ai" });
    print(JSON.stringify(policy));
  },
};

export function sameInstallation(row: StoredConnection, policy: Policy) {
  return (
    !!policy.installation &&
    row.details.installation === policy.installation &&
    row.details.origin === policy.origin &&
    row.details.hub === config().APP_URL
  );
}
