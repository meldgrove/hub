import { z } from "zod";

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
});
export type OauthRequest = z.infer<typeof oauthRequestSchema>;

export const oauthDecisionSchema = z.object({ approve: z.boolean() });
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
