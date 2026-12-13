import { z } from "zod";
export const peers = ["crm", "event", "iam", "helpdesk", "backups"] as const;
export type Peer = (typeof peers)[number];
export const names = {
  hub: "Hub",
  crm: "CRM",
  event: "Event",
  iam: "IAM",
  helpdesk: "Helpdesk",
  backups: "Backups",
} as const;
export const switchCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("connect"),
    app: z.enum(peers),
    code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  }),
  z.strictObject({ action: z.literal("disconnect"), app: z.enum(peers) }),
]);
export type SwitchCommand = z.infer<typeof switchCommand>;
export type PairStatus = { id: Peer; origin: string; connected: boolean };
