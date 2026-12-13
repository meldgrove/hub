import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { SPACE_ROLES } from "@hub/shared/handbook/roles";
import type { AgendaSource } from "../../agenda/source";
import { getDb } from "../../db/client";
import { currentStaff } from "../../directory/access";
import { users } from "../../db/schema";
import type { Principal } from "./principal";
import { changeSets, spaceMembers, spaces } from "./schema";
import { visibilityOf } from "./spaces/visibility";

/**
 * Change sets waiting for review in the spaces where the person is an owner
 * or editor (as on My tasks). They wait without a date.
 */
export const handbookAgenda: AgendaSource = {
  id: "handbook",
  async read(person) {
    const db = getDb();
    const [user] = await db
      .select({ email: users.email, name: users.name, role: users.role })
      .from(users)
      .where(and(currentStaff(), eq(users.id, person.id)));
    if (!user?.role) return { state: "ok", items: [], rest: 0 };
    const principal: Principal = {
      kind: "user",
      id: person.id,
      email: user.email,
      name: user.name,
      isAdmin: user.role === "admin" || user.role === "superadmin",
      channel: "web",
      agent: false,
      clientName: null,
    };
    const visibility = await visibilityOf(db, principal);
    const rows = await db
      .select({
        id: changeSets.id,
        number: changeSets.number,
        title: changeSets.title,
        updatedAt: changeSets.updatedAt,
        space: spaces.name,
      })
      .from(changeSets)
      .innerJoin(spaces, eq(spaces.id, changeSets.spaceId))
      .innerJoin(spaceMembers, and(eq(spaceMembers.spaceId, spaces.id), eq(spaceMembers.userId, person.id)))
      .where(
        and(
          eq(changeSets.status, "in_review"),
          inArray(spaceMembers.role, [...SPACE_ROLES]),
          isNull(spaces.archivedAt),
          // Spaces from GitHub have no change sets.
          eq(spaces.source, "pages"),
          visibility.changeSets(),
        ),
      )
      .orderBy(desc(changeSets.updatedAt));
    const items = rows.map((row) => ({
      id: row.id,
      source: "handbook" as const,
      kind: "review" as const,
      action: null,
      count: null,
      title: row.title,
      ref: `#${row.number}`,
      context: row.space,
      due: null,
      at: row.updatedAt.toISOString(),
      waitingFor: null,
      url: `/handbook/changes/${row.number}`,
      note: null,
    }));
    return { state: "ok", items, rest: 0 };
  },
};
