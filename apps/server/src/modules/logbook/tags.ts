import { and, eq, ne, sql } from "drizzle-orm";
import type { Db, Tx } from "../../db/client";
import { logbookTags } from "../../db/schema";
import type { Actor } from "../../auth/principal";
import { audit } from "../../core/audit";
import { notFound } from "../../http/errors";
import { invalid } from "./entries";

/*
 * Tags are managed by admins. They are never deleted: an inactive tag stays
 * on its entries but cannot be chosen any more.
 */

async function assertUniqueName(tx: Tx, name: string, exceptId?: string) {
  const [taken] = await tx
    .select({ id: logbookTags.id })
    .from(logbookTags)
    .where(
      and(
        sql`lower(${logbookTags.name}) = lower(${name})`,
        exceptId ? ne(logbookTags.id, exceptId) : undefined,
      ),
    );
  if (taken) throw invalid("name", "A tag with this name exists");
}

export async function createTag(db: Db, actor: Actor, name: string) {
  return db.transaction(async (tx) => {
    await assertUniqueName(tx, name);
    const [row] = await tx.insert(logbookTags).values({ name }).returning({ id: logbookTags.id });
    await audit(tx, actor, {
      action: "logbook.tag_created",
      entityType: "logbook_tag",
      entityId: row!.id,
      summary: `Created the Logbook tag "${name}"`,
    });
    return row!;
  });
}

export async function updateTag(
  db: Db,
  actor: Actor,
  id: string,
  input: { name?: string; active?: boolean },
) {
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(logbookTags).where(eq(logbookTags.id, id)).for("update");
    if (!current) throw notFound("This tag does not exist");
    const changes: string[] = [];
    if (input.name !== undefined && input.name !== current.name) {
      await assertUniqueName(tx, input.name, id);
      changes.push(`renamed to "${input.name}"`);
    }
    if (input.active !== undefined && input.active !== current.isActive)
      changes.push(input.active ? "activated" : "deactivated");
    if (changes.length === 0) return;
    await tx
      .update(logbookTags)
      .set({
        name: input.name ?? current.name,
        isActive: input.active ?? current.isActive,
        updatedAt: sql`now()`,
      })
      .where(eq(logbookTags.id, id));
    await audit(tx, actor, {
      action: "logbook.tag_updated",
      entityType: "logbook_tag",
      entityId: id,
      summary: `Logbook tag "${current.name}": ${changes.join(", ")}`,
    });
  });
}
