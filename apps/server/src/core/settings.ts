import { eq, sql } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { settings } from "../db/schema";
import { storedSecrets } from "./crypto";
import { renewSecrets } from "./rotate-secrets";

export async function getSetting(db: DbOrTx, key: string): Promise<Record<string, unknown> | undefined> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key));
  return row?.value;
}

export async function putSetting(db: DbOrTx, key: string, value: Record<string, unknown>) {
  const saved = renewSecrets(value, storedSecrets);
  await db
    .insert(settings)
    .values({ key, value: saved })
    .onConflictDoUpdate({ target: settings.key, set: { value: saved, updatedAt: sql`now()` } });
}

export async function deleteSetting(db: DbOrTx, key: string) {
  await db.delete(settings).where(eq(settings.key, key));
}
