import { highestRole, type Role } from "@hub/shared/roles";
import { config } from "../config";

/** The group of each role (GROUP_* settings); null: no group gives that role. */
export function roleGroups(): Record<Role, string | null> {
  const settings = config();
  return {
    member: settings.GROUP_MEMBERS,
    admin: settings.GROUP_ADMINS,
    superadmin: settings.GROUP_SUPERADMINS,
  };
}

/** Group paths and names compare without leading or trailing slashes. */
export const normalizeGroup = (group: string) => group.trim().replace(/^\/+|\/+$/g, "");
const normalize = normalizeGroup;

/** True when `member` is `group` or one of its subgroups (`/a/b` is in `/a`). */
export function inGroup(member: string, group: string): boolean {
  const a = normalize(member);
  const b = normalize(group);
  return b !== "" && (a === b || a.startsWith(`${b}/`));
}

/** The highest role any of these groups gives, or null. */
export function roleFromGroups(memberOf: readonly string[], groups = roleGroups()): Role | null {
  const roles: Role[] = [];
  for (const [role, group] of Object.entries(groups) as [Role, string | null][]) {
    if (group && memberOf.some((member) => inGroup(member, group))) roles.push(role);
  }
  return highestRole(roles);
}

/** A team found in group paths: the direct subgroup of the teams group, by its path. */
export type ClaimTeam = { path: string; name: string };

/**
 * The teams of these group paths: each direct subgroup of `teamsGroup` that a
 * path is in (members of a team's subgroups belong to the team). Needs full
 * paths, such as `/teams/Engineering`; plain names match nothing.
 */
export function teamsFromGroups(memberOf: readonly string[], teamsGroup = config().GROUP_TEAMS): ClaimTeam[] {
  if (!teamsGroup) return [];
  const parent = normalize(teamsGroup);
  if (!parent) return [];
  const found = new Map<string, ClaimTeam>();
  for (const member of memberOf) {
    const path = normalize(member);
    if (!path.startsWith(`${parent}/`)) continue;
    const name = path.slice(parent.length + 1).split("/")[0];
    if (!name) continue;
    found.set(name, { path: `/${parent}/${name}`, name });
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** A groups claim as a list: an array of strings, or one string. */
export function claimGroups(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return [];
}
