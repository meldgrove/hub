import { z } from "zod";
export const peers = ["crm", "event", "iam", "helpdesk", "backup"] as const;
export type Peer = (typeof peers)[number];
export const peerId = z.enum([...peers, "backups"]).transform((id) => (id === "backups" ? "backup" : id));
export const names = {
  hub: "Hub",
  crm: "CRM",
  event: "Event",
  iam: "IAM",
  helpdesk: "Helpdesk",
  backup: "Backup",
} as const;
export const switchCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("connect"),
    app: peerId,
    code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  }),
  z.strictObject({ action: z.literal("disconnect"), app: peerId }),
]);
export type SwitchCommand = z.infer<typeof switchCommand>;
export type PairStatus = { id: Peer; origin: string; connected: boolean };
