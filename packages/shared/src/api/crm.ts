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
  followUps: z.boolean(),
  pending: z.object({ id: z.guid(), name: z.string(), followUps: z.boolean() }).nullable(),
  /** Changes with the account or policy. Stale screens cannot search another account. */
  binding: z.string().nullable(),
});
export type CrmAccount = z.infer<typeof crmAccountSchema>;
export const crmConfirmSchema = z.strictObject({ id: z.guid(), approve: z.boolean() });

export const crmQuery = z.string().trim().min(1).max(100);
export const crmLookupSchema = z.strictObject({ query: crmQuery, binding: z.hash("sha256") });
export type CrmResults = { contacts: { name: string; url: string }[] };

const record = z.object({
  entityType: z.enum(["contact", "organization", "deal"]),
  entityId: z.uuid(),
  revision: z.uuid(),
});
export const crmFollowUps = z.object({
  today: z.iso.date(),
  canWrite: z.boolean(),
  items: z.array(
    record.extend({ action: z.string().min(1).max(500), dueDate: z.iso.date(), label: z.string() }),
  ),
});
export type CrmFollowUps = z.infer<typeof crmFollowUps>;
export const readCrmFollowUps = z.strictObject({ binding: z.hash("sha256") });
export const changeCrmFollowUp = z.strictObject({
  ...record.shape,
  dueDate: z.iso
    .date()
    .refine((day) => !day.startsWith("0000-"))
    .nullable(),
});
export type CrmFollowUpChange = z.infer<typeof changeCrmFollowUp>;
export const updateCrmFollowUp = readCrmFollowUps.extend({ change: changeCrmFollowUp });
