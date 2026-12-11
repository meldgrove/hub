import { sql, type Column, type SQL } from "drizzle-orm";
import type { DbOrTx } from "../db/client";
import { teamsOf } from "../directory/teams";

/*
 * Who may read a document of the shared index, and what a reader holds
 * (`docs/architecture.md`, Search). A document names its readers as keys:
 * `everyone` (every member), `team:<team id>` and `person:<user id>`. A
 * reader (a person, their AI app, a bot) holds keys too; it may read a
 * document when they share one. Search by words and by meaning filters by
 * them, and PostgreSQL decides last.
 */

export const EVERYONE = "everyone";

/** Who may read a document: every member, or only these teams and people. */
export type Readers = "everyone" | { teams: readonly string[]; people: readonly string[] };

/** A document's readers as the index stores them: sorted, each once. */
export function readerKeys(readers: Readers): string[] {
  if (readers === "everyone") return [EVERYONE];
  const keys = [...readers.teams.map((id) => `team:${id}`), ...readers.people.map((id) => `person:${id}`)];
  return [...new Set(keys)].sort();
}

/** What a reader may read: the keys it holds. Make one with `personViewer` or `serviceViewer`. */
export type Viewer = { readonly keys: readonly string[] };

/**
 * A person (and the AI apps that act as them): what every member reads,
 * their own documents and those of their active teams.
 */
export async function personViewer(db: DbOrTx, userId: string): Promise<Viewer> {
  const teams = (await teamsOf(db, [userId])).get(userId) ?? [];
  return { keys: [EVERYONE, `person:${userId}`, ...teams.map((team) => `team:${team.id}`)] };
}

/**
 * A bot (service token): what every member reads, and what the teams an
 * admin added to its token read.
 */
export function serviceViewer(teamIds: readonly string[]): Viewer {
  return { keys: [EVERYONE, ...teamIds.map((id) => `team:${id}`)] };
}

/**
 * SQL: the viewer may read the row whose readers are in `readers` (a
 * `text[]` column such as `knowledge_documents.readers`): they share a key.
 * Every query of the shared index for a viewer uses it.
 */
export function readableBy(viewer: Viewer, readers: Column | SQL): SQL {
  const keys = sql.join(
    viewer.keys.map((key) => sql`${key}`),
    sql`, `,
  );
  return sql`${readers} && array[${keys}]::text[]`;
}
