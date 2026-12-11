import { isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { MeetingSettings, MeetingSettingsInput } from "@hub/shared/api/meetings";
import { getSetting, putSetting } from "../../core/settings";
import type { DbOrTx } from "../../db/client";
import { users } from "../../db/schema";

/** What admins set for Meetings: the organization's email domains and how long logs are kept. */

const KEY = "meetings";

const storedSchema = z.object({
  internalDomains: z.array(z.string()).catch([]),
  retentionMonths: z.number().int().positive().nullable().catch(null),
});

async function stored(db: DbOrTx) {
  return storedSchema.parse((await getSetting(db, KEY)) ?? { internalDomains: [], retentionMonths: null });
}

/** The domains of the email addresses of the Hub's people. */
async function peopleDomains(db: DbOrTx): Promise<string[]> {
  const domain = sql<string>`lower(split_part(${users.email}, '@', 2))`;
  const rows = await db
    .selectDistinct({ domain })
    .from(users)
    .where(isNotNull(users.role))
    .orderBy(domain)
    .limit(50);
  return rows.map((row) => row.domain).filter(Boolean);
}

export async function meetingSettings(db: DbOrTx): Promise<MeetingSettings> {
  const [settings, domains] = await Promise.all([stored(db), peopleDomains(db)]);
  return { ...settings, peopleDomains: domains };
}

export async function saveMeetingSettings(db: DbOrTx, input: MeetingSettingsInput) {
  await putSetting(db, KEY, input);
}

/** The organization's domains: the ones an admin set, else those of the Hub's people. */
export async function internalDomains(db: DbOrTx): Promise<Set<string>> {
  const { internalDomains: set } = await stored(db);
  return new Set(set.length > 0 ? set : await peopleDomains(db));
}

export async function retentionMonths(db: DbOrTx): Promise<number | null> {
  return (await stored(db)).retentionMonths;
}
