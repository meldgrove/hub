import { z } from "zod";
import { crmAccountSchema } from "./crm";

/** Accounts each person connects for themselves. */
export const PROVIDERS = ["google", "notion"] as const;
export const providerSchema = z.enum(PROVIDERS);
export type Provider = z.infer<typeof providerSchema>;

/** What the Hub reads from a Google account; each needs its own permission. */
export const GOOGLE_PERMISSIONS = ["calendar", "email"] as const;
export type GooglePermission = (typeof GOOGLE_PERMISSIONS)[number];

/** One account a person can connect, and its state. */
export const connectionSchema = z.object({
  provider: providerSchema,
  /** The installation has set up this provider (an admin does, once). */
  available: z.boolean(),
  /**
   * connected; reconnect: the provider ended the access, connect again;
   * null: not connected.
   */
  status: z.enum(["connected", "reconnect"]).nullable(),
  /** The connected account: the Google address or the Notion workspace. */
  account: z.string().nullable(),
  /** Google: permissions the person did not grant. */
  missing: z.array(z.enum(GOOGLE_PERMISSIONS)),
  connectedAt: z.string().nullable(),
});
export type Connection = z.infer<typeof connectionSchema>;

export const connectionListSchema = z.object({
  items: z.array(connectionSchema),
  crm: crmAccountSchema.optional(),
});
export type ConnectionList = z.infer<typeof connectionListSchema>;

/** Where the browser goes to grant access. */
export const connectStartSchema = z.object({ url: z.url() });
export type ConnectStart = z.infer<typeof connectStartSchema>;

/** How a connection attempt ended, in the query of the settings page it returns to. */
export const CONNECT_RESULTS = ["connected", "cancelled", "failed"] as const;
export type ConnectResult = (typeof CONNECT_RESULTS)[number];
