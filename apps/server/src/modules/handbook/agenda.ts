import { and, eq } from "drizzle-orm";
import type { AgendaSource } from "../../agenda/source";
import { getDb } from "../../db/client";
import { currentStaff } from "../../directory/access";
import { users } from "../../db/schema";
import { listChangeSets } from "./changes/view";
import type { Principal } from "./principal";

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
    const waiting = await listChangeSets(db, principal, { review: true });
    const items = waiting.map((changeSet) => ({
      id: changeSet.id,
      source: "handbook" as const,
      kind: "review" as const,
      action: null,
      count: null,
      title: changeSet.title,
      ref: `#${changeSet.number}`,
      context: changeSet.space.name,
      due: null,
      at: changeSet.updatedAt,
      waitingFor: null,
      url: `/handbook/changes/${changeSet.number}`,
      note: null,
    }));
    return { state: "ok", items, rest: 0 };
  },
};
