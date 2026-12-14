import { sql } from "drizzle-orm";
import type { Role } from "@hub/shared/roles";
import { getDb } from "../db/client";
import { configuredSource, prepareDirectory } from "../directory/access";
import { users } from "../db/schema";
import { createApp } from "../http/app";

/** Empties every table between tests. */
export async function resetDatabase() {
  await getDb().execute(sql`
    truncate table switcher_pairs, handbook_change_set_events, handbook_change_set_items, handbook_change_sets,
      handbook_drafts, handbook_edit_locks, handbook_files, handbook_redirects, handbook_page_links,
      handbook_page_revisions, handbook_pages, handbook_space_members, handbook_space_teams,
      handbook_git_sources, handbook_spaces,
      meeting_events, meeting_drafts, meeting_decisions, meeting_attendees, meeting_skips,
      meeting_reminders, meeting_dismissals, meetings,
      logbook_responses, logbook_versions, logbook_proposals, logbook_events, logbook_addenda,
      logbook_revisions, logbook_outcomes, logbook_decisions, logbook_participants, logbook_relations,
      logbook_entry_tags, logbook_entry_teams, logbook_entries, logbook_tags,
      knowledge_queue, knowledge_documents,
      agent_activity, credential_teams, credentials, oauth_requests, oauth_grants, oauth_clients,
      briefs, brief_preferences, connection_requests, connections, user_teams, teams, audit_log, settings,
      sessions, accounts, verifications, auth_rate_limits, native_logouts, users
      restart identity cascade
  `);
  await prepareDirectory(getDb());
}

export async function createUser(role: Role | null, options: { email?: string; name?: string } = {}) {
  const email = options.email ?? `${role ?? "nobody"}-${Math.random().toString(36).slice(2, 8)}@example.org`;
  const [user] = await getDb()
    .insert(users)
    .values({
      email,
      name: options.name ?? role ?? "",
      role,
      roleSource: role ? configuredSource() : null,
      directoryId: role ? crypto.randomUUID() : null,
      roleCheckedAt: role ? new Date() : null,
    })
    .returning();
  return user!;
}

let app: ReturnType<typeof createApp> | undefined;

/** The app, created once per test file. */
export function testApp() {
  app ??= createApp();
  return app;
}

/**
 * A request to the app as `userId` (the test resolver in api tests reads the
 * x-test-user header), or with a bearer `token`. JSON bodies are sent with
 * the app's origin.
 */
export async function request(
  method: string,
  path: string,
  options: {
    userId?: string;
    token?: string;
    body?: unknown;
    form?: FormData;
    headers?: Record<string, string>;
  } = {},
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test responses are read loosely
): Promise<{ status: number; body: any; headers: Headers }> {
  const headers: Record<string, string> = { origin: "http://localhost:3000", accept: "application/json" };
  if (options.userId) headers["x-test-user"] = options.userId;
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  Object.assign(headers, options.headers);
  const response = await testApp().request(path, {
    method,
    headers,
    body: options.form ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
  const type = response.headers.get("content-type") ?? "";
  const text = await response.text();
  return {
    status: response.status,
    body: text && type.includes("json") ? JSON.parse(text) : text,
    headers: response.headers,
  };
}
