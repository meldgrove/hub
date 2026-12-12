import { z } from "zod";
import { idSchema, nullableText, pageQuerySchema } from "./common";
import { KNOWLEDGE_SOURCE_PATTERN } from "./search";

/*
 * AI apps (Claude, Le Chat, ChatGPT) that people connect to the Hub over
 * MCP: the consent screen of a sign-in, and the apps a person connected.
 */

/** A pending sign-in of an app, as the consent screen shows it. */
export const oauthRequestSchema = z.object({
  id: z.string(),
  /** The app's own claim; checked only for metadata documents (`clientHost`). */
  clientName: z.string(),
  /** Host of the app's metadata document, which vouches for it; null for apps that registered themselves. */
  clientHost: z.string().nullable(),
  /** Where the browser goes after the decision, e.g. `claude.ai` or `http://127.0.0.1:8787`. */
  redirectHost: z.string(),
  registration: z.enum(["dynamic", "metadata_document"]),
  expiresAt: z.string(),
  /** Whether admins see what the app asks (the activity log is on). */
  activityLogged: z.boolean(),
  /** Available only when both the organisation and the person connected CRM. */
  crm: z.object({ binding: z.hash("sha256"), account: z.string(), origin: z.string() }).optional(),
});
export type OauthRequest = z.infer<typeof oauthRequestSchema>;

export const oauthDecisionSchema = z.object({
  approve: z.boolean(),
  crmBinding: z.hash("sha256").optional(),
});
export type OauthDecision = z.infer<typeof oauthDecisionSchema>;

/** Where the browser goes next: back to the app, with a code or an error. */
export const oauthDecisionResultSchema = z.object({ redirectUrl: z.string() });
export type OauthDecisionResult = z.infer<typeof oauthDecisionResultSchema>;

/** An app the person connected. */
export const connectedAppSchema = z.object({
  /** The consent (grant); disconnecting ends it. */
  id: z.string(),
  name: z.string(),
  clientHost: z.string().nullable(),
  crm: z.boolean().optional(),
  connectedAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type ConnectedApp = z.infer<typeof connectedAppSchema>;

export const connectedAppListSchema = z.object({
  items: z.array(connectedAppSchema),
  /** The address to add in the app, e.g. https://hub.example.org/mcp */
  mcpUrl: z.string(),
});
export type ConnectedAppList = z.infer<typeof connectedAppListSchema>;

/*
 * Service tokens: admins create them for bots such as Crew, which search the
 * Hub's knowledge with them (`POST /api/v1/knowledge/search`).
 */

/** A team a service token's bot reads for. */
export const tokenTeamSchema = z.object({ id: z.string(), name: z.string() });
export type TokenTeam = z.infer<typeof tokenTeamSchema>;

/** A service token, without its secret. */
export const serviceTokenSchema = z.object({
  id: z.string(),
  name: z.string(),
  /**
   * Teams whose documents its bot reads too, besides what every member
   * reads. The bot may repeat them wherever it answers.
   */
  teams: z.array(tokenTeamSchema),
  /** The first characters, to recognize it, e.g. `hub_svc_Ab3d…`. */
  prefix: z.string(),
  /** The admin who created it; null when that person is gone. */
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  /** When it stops working; null: never. */
  expiresAt: z.string().nullable(),
});
export type ServiceToken = z.infer<typeof serviceTokenSchema>;

export const serviceTokenListSchema = z.object({
  items: z.array(serviceTokenSchema),
  /** Where bots search, e.g. https://hub.example.org/api/v1/knowledge/search */
  searchUrl: z.string(),
  /** The active teams an admin can add to a token. */
  teams: z.array(tokenTeamSchema),
});
export type ServiceTokenList = z.infer<typeof serviceTokenListSchema>;

/** Days a new service token can work, at most (10 years). */
export const MAX_TOKEN_DAYS = 3650;

/** Most teams on one service token. */
export const MAX_TOKEN_TEAMS = 50;

const tokenTeamIds = z.array(idSchema).max(MAX_TOKEN_TEAMS);

export const serviceTokenCreateSchema = z.object({
  name: z.string().trim().min(1, "Add a name, e.g. the bot that uses it").max(80),
  /** Days until it stops working; null: never. */
  expiresInDays: z.number().int().min(1).max(MAX_TOKEN_DAYS).nullable().default(90),
  /** Teams whose documents the bot reads too; none: only what every member reads. */
  teamIds: tokenTeamIds.default([]),
});
export type ServiceTokenCreate = z.input<typeof serviceTokenCreateSchema>;

/** The teams of a service token, all at once. */
export const serviceTokenTeamsSchema = z.object({ teamIds: tokenTeamIds });
export type ServiceTokenTeams = z.infer<typeof serviceTokenTeamsSchema>;

/** A new service token. `secret` is shown once and never stored. */
export const serviceTokenCreatedSchema = serviceTokenSchema.extend({ secret: z.string() });
export type ServiceTokenCreated = z.infer<typeof serviceTokenCreatedSchema>;

/*
 * The knowledge API for bots (`Authorization: Bearer hub_svc_…`). The shape
 * is Connector's, so bots that used Connector only change the address and
 * the token.
 */

/** Longest text of a result, in characters. */
export const MAX_KNOWLEDGE_TEXT = 4000;

export const knowledgeSearchSchema = z.object({
  query: z.string().trim().min(1).max(500),
  limit: z.coerce.number().int().min(1).max(20).default(6),
  /**
   * Only documents of these sources: module IDs (e.g. `handbook`) or
   * collections (e.g. `itkb`, a Handbook space's name for bots); all when
   * left out.
   */
  sources: z.array(z.string().regex(KNOWLEDGE_SOURCE_PATTERN, "Not a source")).min(1).max(20).optional(),
});
export type KnowledgeSearch = z.input<typeof knowledgeSearchSchema>;

export const knowledgeResultSchema = z.object({
  /** The document's ID, e.g. `logbook:<entry id>`. */
  id: z.string(),
  title: z.string(),
  /** The document in the Hub, for people to open. */
  url: z.string(),
  /** What the bot answers from: the whole text, or its start and the parts that matched (at most MAX_KNOWLEDGE_TEXT). */
  text: z.string(),
  /** Reference, kind and status, e.g. `LB-12 · decision · accepted`. */
  section: z.string().nullable(),
  /** The document's collection (e.g. `itkb`) when it has one, else its module (e.g. `handbook`). */
  source: z.string(),
  date: z.string().nullable(),
});
export type KnowledgeResult = z.infer<typeof knowledgeResultSchema>;

export const knowledgeResponseSchema = z.object({ results: z.array(knowledgeResultSchema) });
export type KnowledgeResponse = z.infer<typeof knowledgeResponseSchema>;

/*
 * The activity log: what AI apps and bots asked (Administration → AI
 * activity). Never what the results said.
 */

export const activityEntrySchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  /** The person an app acted for, or the bot's name. */
  actor: z.string(),
  /** app: a person's AI app (MCP); bot: a service token (knowledge API). */
  channel: z.enum(["app", "bot"]),
  /** The app's name, e.g. "Claude"; null for bots. */
  client: z.string().nullable(),
  /** The MCP tool (search, fetch, find_people, or a module's, e.g. get_meeting_log) or search. */
  action: z.string(),
  /** The search words, the document ID or the name looked up. */
  query: z.string().nullable(),
  /** How many results; null when the request failed. */
  results: z.number().int().nullable(),
  ms: z.number().int(),
});
export type ActivityEntry = z.infer<typeof activityEntrySchema>;

export const activityListQuerySchema = pageQuerySchema.extend({
  /** Words in the person, bot, app or query. */
  q: nullableText(100).optional(),
});
export type ActivityListQuery = z.infer<typeof activityListQuerySchema>;

export const activityListSchema = z.object({
  items: z.array(activityEntrySchema),
  total: z.number().int(),
  /** Days the log keeps entries; 0: it records nothing. */
  days: z.number().int(),
});
export type ActivityList = z.infer<typeof activityListSchema>;
