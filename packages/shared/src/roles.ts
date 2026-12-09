import { z } from "zod";

/**
 * Who may do what. Roles come from the identity provider's groups
 * (docs/identity-and-access.md); the higher role wins.
 * - member: uses the Hub (overview, decisions, people).
 * - admin: also sees everyone's access, the directory and the audit log, and sets up the Hub.
 */
export const ROLES = ["member", "admin"] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

const RANK: Record<Role, number> = { member: 0, admin: 1 };

/** True when `role` includes everything `needed` may do. */
export function hasRole(role: Role | null | undefined, needed: Role): boolean {
  return role ? RANK[role] >= RANK[needed] : false;
}

/** The highest of several roles, or null for none. */
export function highestRole(roles: Iterable<Role>): Role | null {
  let best: Role | null = null;
  for (const role of roles) if (!best || RANK[role] > RANK[best]) best = role;
  return best;
}
