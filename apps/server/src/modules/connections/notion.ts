import type { Task } from "@hub/shared/api/overview";
import { config } from "../../config";
import {
  oauthErrorCode,
  ProviderAccessError,
  ProviderError,
  providerFetch,
  providerJson,
  type TokenSet,
} from "./http";

const API = "https://api.notion.com/v1";
/** Search and data source queries return only titles unless `filter_properties` names more. */
export const NOTION_VERSION = "2026-12-01";

function client() {
  const { NOTION_CLIENT_ID: id, NOTION_CLIENT_SECRET: secret } = config();
  if (!id || !secret) throw new Error("Notion is not set up");
  return { id, secret };
}

/** Where the person picks what the Hub may read in their Notion. */
export function notionAuthorizeUrl(input: { state: string; redirectUri: string }): string {
  const url = new URL(`${API}/oauth/authorize`);
  url.search = new URLSearchParams({
    client_id: client().id,
    redirect_uri: input.redirectUri,
    response_type: "code",
    owner: "user",
    state: input.state,
  }).toString();
  return url.toString();
}

type TokenAnswer = {
  access_token: string;
  refresh_token?: string | null;
  workspace_id?: string;
  workspace_name?: string | null;
  owner?: { type?: string; user?: { id?: string } };
};

/** A request to Notion's OAuth endpoints, signed with the integration's client ID and secret. */
function oauthRequest(path: string, body: Record<string, string>) {
  const { id, secret } = client();
  return providerFetch("notion", `${API}/oauth/${path}`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      "content-type": "application/json",
      "notion-version": NOTION_VERSION,
    },
    body: JSON.stringify(body),
  });
}

async function tokenRequest(body: Record<string, string>): Promise<TokenAnswer> {
  const response = await oauthRequest("token", body);
  if (!response.ok) {
    if ((await oauthErrorCode(response)) === "invalid_grant") throw new ProviderAccessError("notion");
    throw new ProviderError("notion", response.status);
  }
  return providerJson<TokenAnswer>("notion", response);
}

const tokenSet = (answer: TokenAnswer, refreshToken: string | null): TokenSet => ({
  accessToken: answer.access_token,
  refreshToken: answer.refresh_token ?? refreshToken,
  // Notion does not say when its tokens expire: refreshed when it rejects one.
  expiresAt: null,
  scopes: [],
});

export async function notionExchange(
  code: string,
  redirectUri: string,
): Promise<TokenSet & { accountId: string; accountName: string; workspaceId: string | null }> {
  const answer = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
  const userId = answer.owner?.user?.id;
  if (!userId) throw new ProviderError("notion", null);
  return {
    ...tokenSet(answer, null),
    accountId: userId,
    accountName: answer.workspace_name?.trim() || "Notion",
    workspaceId: answer.workspace_id ?? null,
  };
}

export async function notionRefresh(refreshToken: string): Promise<TokenSet> {
  return tokenSet(
    await tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken }),
    refreshToken,
  );
}

/** Ends the Hub's access at Notion. Best effort: the person can also remove it in Notion's settings. */
export async function notionRevoke(token: string): Promise<void> {
  const response = await oauthRequest("revoke", { token });
  await response.body?.cancel();
}

type RichText = { plain_text?: string }[];
type PropertySchema = { id: string; type: string };
type DataSource = {
  object: "data_source";
  id: string;
  title?: RichText;
  database_type?: string | null;
  in_trash?: boolean;
  properties?: Record<string, PropertySchema>;
};
type PageProperty = {
  id: string;
  type: string;
  title?: RichText;
  status?: { name?: string } | null;
  date?: { start?: string } | null;
};
type Page = { id: string; url?: string; properties?: Record<string, PageProperty> };

const plain = (text: RichText | undefined) =>
  (text ?? [])
    .map((part) => part.plain_text ?? "")
    .join("")
    .trim();

async function notionRequest<T>(token: string, path: string, body?: unknown): Promise<T> {
  const headers = {
    authorization: `Bearer ${token}`,
    "notion-version": NOTION_VERSION,
    accept: "application/json",
    ...(body === undefined ? {} : { "content-type": "application/json" }),
  };
  const init = { method: body === undefined ? "GET" : "POST", headers, body: JSON.stringify(body) };
  let response = await providerFetch("notion", `${API}${path}`, init);
  if (response.status === 429) {
    // Wait once when Notion asks for a short pause; longer ones fail this request.
    const seconds = Number(response.headers.get("retry-after"));
    await response.body?.cancel();
    if (!(seconds >= 0 && seconds <= 5)) throw new ProviderError("notion", 429);
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    response = await providerFetch("notion", `${API}${path}`, init);
  }
  return providerJson<T>("notion", response);
}

/** The task databases the person shared with the Hub (Notion's "Tasks" type). */
async function searchTaskSources(token: string): Promise<DataSource[]> {
  const found: DataSource[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page += 1) {
    const answer = await notionRequest<{
      results?: DataSource[];
      has_more?: boolean;
      next_cursor?: string | null;
    }>(token, "/search", {
      filter: { property: "object", value: "data_source" },
      page_size: 100,
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    found.push(...(answer.results ?? []).filter((source) => source.object === "data_source"));
    if (!answer.has_more || !answer.next_cursor) break;
    cursor = answer.next_cursor;
  }
  return found.filter((source) => source.database_type === "tasks" && !source.in_trash);
}

const ASSIGNEE = /assign|zuständig|zugewiesen|verantwort|owner|bearbeit/i;
const DUE = /due|fällig|frist|deadline/i;

/** Which properties hold the title, assignee, status and due date; null without assignee or status. */
export function taskProperties(properties: Record<string, PropertySchema>) {
  const entries = Object.entries(properties);
  const ofType = (type: string) => entries.filter(([, property]) => property.type === type);
  const people = ofType("people");
  const dates = ofType("date");
  const title = ofType("title")[0];
  const assignee = people.find(([name]) => ASSIGNEE.test(name)) ?? people[0];
  const status = ofType("status")[0];
  const due = dates.find(([name]) => DUE.test(name)) ?? (dates.length === 1 ? dates[0] : undefined);
  if (!title || !assignee || !status) return null;
  return { title, assignee, status, due };
}

/**
 * The person's open tasks: in every task database they shared with the Hub,
 * the pages assigned to them whose status is not in the Complete group.
 * `known` are task databases found before: Notion's search is not complete.
 */
export async function notionTasks(
  token: string,
  known: string[],
): Promise<{ tasks: Task[]; sources: string[] }> {
  const sources = new Map((await searchTaskSources(token)).map((source) => [source.id, source]));
  for (const id of known.slice(0, 20)) {
    if (sources.has(id)) continue;
    try {
      const source = await notionRequest<DataSource>(token, `/data_sources/${encodeURIComponent(id)}`);
      if (source.database_type === "tasks" && !source.in_trash) sources.set(source.id, source);
    } catch (error) {
      // Gone, or no longer shared with the Hub.
      if (!(error instanceof ProviderError && error.status === 404)) throw error;
    }
  }
  const tasks: Task[] = [];
  const readable: string[] = [];
  for (const source of [...sources.values()].slice(0, 20)) {
    const fields = taskProperties(source.properties ?? {});
    if (!fields) continue;
    // Property IDs come URL-encoded from Notion (e.g. "%3AUPp"): passed as they are.
    const query = [fields.title, fields.status, ...(fields.due ? [fields.due] : [])]
      .map(([, property]) => `filter_properties=${property.id.replace(/[^\w%.~-]/g, encodeURIComponent)}`)
      .join("&");
    let answer: { results?: Page[] };
    try {
      answer = await notionRequest(token, `/data_sources/${encodeURIComponent(source.id)}/query?${query}`, {
        filter: {
          and: [
            { property: fields.assignee[0], people: { contains: "me" } },
            { property: fields.status[0], status: { group_does_not_equal: "Complete" } },
          ],
        },
        sorts: fields.due
          ? [{ property: fields.due[0], direction: "ascending" }]
          : [{ timestamp: "last_edited_time", direction: "descending" }],
        page_size: 50,
      });
    } catch (error) {
      if (error instanceof ProviderError && error.status === 404) continue;
      throw error;
    }
    readable.push(source.id);
    const sourceName = plain(source.title) || "Notion";
    for (const page of answer.results ?? []) {
      const properties = Object.values(page.properties ?? {});
      const byId = (id: string) => properties.find((property) => property.id === id);
      if (!page.url?.startsWith("https://")) continue;
      tasks.push({
        id: page.id,
        title: plain(byId(fields.title[1].id)?.title) || "—",
        url: page.url,
        status: byId(fields.status[1].id)?.status?.name ?? null,
        due: fields.due ? (byId(fields.due[1].id)?.date?.start ?? null) : null,
        source: sourceName,
      });
    }
  }
  // Due first (soonest first), then the rest.
  tasks.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  return { tasks: tasks.slice(0, 50), sources: readable };
}
