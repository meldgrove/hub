import { asc, eq } from "drizzle-orm";
import type { SpaceTeam } from "@hub/shared/api/handbook/spaces";
import type { DbOrTx } from "../../db/client";
import { teams } from "../../db/schema";

/** The active teams, to choose a space's readers from. */
export async function activeTeams(db: DbOrTx): Promise<SpaceTeam[]> {
  return db
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(eq(teams.isActive, true))
    .orderBy(asc(teams.name));
}
