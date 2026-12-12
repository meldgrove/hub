import { z } from "zod";

/** The operator pins the origin. Both administrator choices default to off. */
export const crmPolicyInput = z
  .strictObject({
    enabled: z.boolean(),
    ai: z.boolean(),
  })
  .refine((value) => !value.ai || value.enabled);
export type CrmPolicyInput = z.infer<typeof crmPolicyInput>;
export type CrmPolicy = CrmPolicyInput & { origin: string | null };

/** No credentials, account IDs or contact data in the connected accounts response. */
export const crmAccountSchema = z.object({
  origin: z.string().nullable(),
  account: z.string().nullable(),
  connected: z.boolean(),
  pending: z.object({ id: z.guid(), name: z.string() }).nullable(),
  /** Changes with the account or policy. Stale screens cannot search another account. */
  binding: z.string().nullable(),
});
export type CrmAccount = z.infer<typeof crmAccountSchema>;
export const crmConfirmSchema = z.strictObject({ id: z.guid(), approve: z.boolean() });

export const crmQuery = z.string().trim().min(1).max(100);
export const crmLookupSchema = z.strictObject({ query: crmQuery, binding: z.hash("sha256") });
export type CrmResults = { contacts: { name: string; url: string }[] };
