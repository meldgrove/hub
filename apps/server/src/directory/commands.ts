import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "../core/audit";
import type { Command } from "../core/modules";
import { deleteSetting, getSetting, putSetting } from "../core/settings";
import { getDb, type Tx } from "../db/client";
import { accounts, teams, userTeams, users, verifications } from "../db/schema";
import { badRequest, conflict } from "../http/errors";
import { AUTHORITY, configuredAuthority, currentStaff, requireAuthority, revokeStaff } from "./access";
import { assignLocal, localTeamKey } from "./local";
import { revokeNative } from "./native";
import { teamsOf } from "./teams";

const authority = z.strictObject({
  issuer: z.url(),
  client: z.string().min(1),
  mode: z.enum(["oidc", "keycloak", "local", "native"]),
  pilot: z.url().optional(),
  bundled: z.url().optional(),
  app: z.url().optional(),
});
const subject = z
  .string()
  .min(1)
  .max(255)
  .refine((value) => value.trim() === value && !value.includes("\0"));
const transfer = z.strictObject({
  id: z.uuid(),
  from: z.string().nullable(),
  to: subject.nullable(),
  reviewed: z.literal(true),
});
const mapping = z.strictObject({
  source: authority.nullable(),
  target: authority,
  people: z.array(transfer),
  teams: z.array(transfer),
});
const individual = z.strictObject({ target: authority, id: z.uuid(), subject, reviewed: z.literal(true) });

async function inventory(tx: Tx) {
  const source = (await getSetting(tx, AUTHORITY)) ?? null;
  const target = configuredAuthority();
  const people = await tx
    .select({
      id: users.id,
      from: users.directoryId,
      disabled: users.staffDisabled,
      role: users.role,
      source: users.roleSource,
      privilege: users.nativePrivilege,
      lastCheck: users.roleCheckedAt,
    })
    .from(users)
    .orderBy(users.id);
  const groups = await tx
    .select({ id: teams.id, from: teams.directoryId, name: teams.name, active: teams.isActive })
    .from(teams)
    .orderBy(teams.id);
  return { source, target, people, teams: groups };
}

/** The template intentionally includes no email, tokens or implied approval. */
export async function mappingTemplate() {
  return getDb().transaction(async (tx) => {
    const { source, target, people, teams } = await inventory(tx);
    const draft = ({ id, from }: { id: string; from: string | null }) => ({
      id,
      from,
      to: from,
      reviewed: false,
    });
    return { source, target, people: people.map(draft), teams: teams.map(draft) };
  });
}

function checkLinks(
  rows: { id: string; from: string | null }[],
  links: z.infer<typeof transfer>[],
  sameIssuer: boolean,
) {
  const byId = new Map(links.map((link) => [link.id, link]));
  const targets = new Set<string>();
  const current = new Map(rows.map((row) => [row.from, row.id]));
  if (links.length !== rows.length || byId.size !== rows.length)
    throw conflict("Include every local ID exactly once");
  for (const row of rows) {
    const link = byId.get(row.id);
    if (!link || link.from !== row.from) throw conflict("The source ID or subject changed");
    if (link.to === null) continue;
    if (targets.has(link.to) || (sameIssuer && current.has(link.to) && current.get(link.to) !== row.id))
      throw conflict("A target identity collides with another owner");
    targets.add(link.to);
  }
  return byId;
}

type State = Awaited<ReturnType<typeof inventory>>;
async function replace(tx: Tx, state: State, plan: z.infer<typeof mapping>, apply: boolean) {
  if (plan.source?.bundled || plan.target.bundled)
    throw conflict("Bundled IAM requires a fresh installation");
  if (plan.source?.pilot || plan.target.pilot) throw conflict("The IAM pilot requires a fresh installation");
  if (plan.source?.mode === "native" || plan.target.mode === "native")
    throw conflict("IAM native sign-in requires a fresh installation");
  if (!isDeepStrictEqual(state.source, plan.source))
    throw conflict("The previous issuer or role source changed");
  const sameIssuer = !plan.source || plan.source.issuer === plan.target.issuer;
  const people = checkLinks(state.people, plan.people, sameIssuer);
  const groups = checkLinks(
    state.teams,
    plan.teams,
    sameIssuer && (!plan.source || plan.source.mode === plan.target.mode),
  );
  for (const group of state.teams) {
    const target = groups.get(group.id)!.to;
    if (target && plan.target.mode === "local" && target !== localTeamKey(group.name))
      throw conflict("Use the local team key or retire this team");
  }
  if (!apply) return;
  await revokeStaff(
    tx,
    state.people.map((person) => person.id),
  );
  await tx.delete(verifications);
  await tx.delete(accounts).where(eq(accounts.providerId, "oidc"));
  await tx
    .update(users)
    .set({ directoryId: null, role: null, roleSource: null, roleCheckedAt: null, updatedAt: sql`now()` });
  const keepLocal = plan.source?.mode === "local" && plan.target.mode === "local";
  if (!keepLocal) await tx.delete(userTeams);
  // Free all previous directory keys before applying the reviewed target set.
  await tx
    .update(teams)
    .set({ directoryId: sql`gen_random_uuid()::text`, isActive: false, updatedAt: sql`now()` });
  for (const group of state.teams) {
    const target = groups.get(group.id)!.to;
    if (!target) {
      await tx.delete(userTeams).where(eq(userTeams.teamId, group.id));
      continue;
    }
    await tx
      .update(teams)
      .set({ directoryId: target, isActive: keepLocal && group.active })
      .where(eq(teams.id, group.id));
  }
  for (const person of state.people) {
    const newSubject = people.get(person.id)!.to;
    // A previous denial survives even when the new provider offers a privileged group.
    const disabled = !newSubject || person.disabled || (!person.role && (!!person.lastCheck || !plan.source));
    const role = keepLocal && !disabled && person.source === "local" ? person.role : null;
    await tx
      .update(users)
      .set({ staffDisabled: disabled, directoryId: newSubject, role, roleSource: role ? "local" : null })
      .where(eq(users.id, person.id));
    if (!role && keepLocal) await tx.delete(userTeams).where(eq(userTeams.userId, person.id));
    if (newSubject)
      await tx
        .insert(accounts)
        .values({ id: randomUUID(), providerId: "oidc", accountId: newSubject, userId: person.id });
  }
  await deleteSetting(tx, "directory");
  await putSetting(tx, AUTHORITY, plan.target);
}

type Operation = "map" | "admin" | "superadmin" | "member" | "enable";

/** Read and apply under the same locks. A changed input or database invalidates the dry run. */
export async function staffOperation(operation: Operation, input: unknown, digest?: string) {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hub.directory_sync'))`);
    await tx.execute(sql`lock table users, accounts, teams, user_teams in share row exclusive mode`);
    const state = await inventory(tx);
    const checksum = createHash("sha256").update(JSON.stringify({ operation, state, input })).digest("hex");
    const apply = digest !== undefined;
    if (apply && checksum !== digest) throw conflict("Repeat the dry run. The review does not match.");
    let id: string | undefined;
    if (operation === "map") {
      const plan = mapping.safeParse(input);
      if (!plan.success || !isDeepStrictEqual(plan.data.target, state.target))
        throw badRequest("Check the target and review every identity and team");
      await replace(tx, state, plan.data, apply);
    } else {
      await requireAuthority(tx);
      const review = individual.safeParse(input);
      if (!review.success || !isDeepStrictEqual(review.data.target, state.target))
        throw badRequest("Review the target, local ID and subject");
      const person = state.people.find((entry) => entry.id === review.data.id);
      if (!person || person.from !== review.data.subject) throw conflict("No matching subject");
      id = person.id;
      if (state.target.mode === "native" && operation !== "enable") {
        if (operation !== "member") {
          const [current] = await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.id, id), currentStaff()));
          if (!current) throw conflict("Only a current IAM member can become an admin");
        }
        if (apply) {
          await revokeNative(tx, id);
          await tx
            .update(users)
            .set({
              nativePrivilege: operation === "member" ? null : operation,
            })
            .where(eq(users.id, id));
        }
      } else if (operation === "member") {
        throw conflict("Removing a reviewed privilege requires IAM native sign-in");
      } else if (operation === "admin" || operation === "superadmin") {
        if (person.disabled || state.target.mode !== "local")
          throw conflict("Only an enabled local identity can become a local admin");
        const assigned = (await teamsOf(tx, [id])).get(id) ?? [];
        if (apply)
          await assignLocal(tx, null, id, {
            role: operation,
            subject: review.data.subject,
            teams: assigned.map((team) => team.name),
          });
      } else {
        if (!person.disabled) throw conflict("This identity is already enabled");
        if (apply) await tx.update(users).set({ staffDisabled: false }).where(eq(users.id, id));
      }
    }
    if (apply)
      await audit(tx, null, {
        action: "staff.reviewed",
        entityType: "directory",
        entityId: id,
        summary: `Operator applied ${operation} (${checksum.slice(0, 16)})`,
      });
    return { applied: apply, operation, checksum, people: state.people.length, teams: state.teams.length };
  });
}

function reviewedCommand(name: Operation, summary: string): Command {
  return {
    name,
    usage: "[--apply <checksum>] < review.json",
    summary,
    async run(args, print) {
      if (args.length && (args.length !== 2 || args[0] !== "--apply" || !args[1]))
        throw badRequest("Use --apply with the dry-run checksum");
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
      let input: unknown;
      try {
        input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        throw badRequest("Provide the review as JSON on standard input");
      }
      print(JSON.stringify(await staffOperation(name, input, args[1])));
    },
  };
}

export const staffCommands: Command[] = [
  {
    name: "inventory",
    usage: "",
    summary: "Write a private identity mapping template for the configured provider.",
    async run(args, print) {
      if (args.length) throw badRequest("Inventory takes no arguments");
      print(JSON.stringify(await mappingTemplate(), null, 2));
    },
  },
  reviewedCommand("map", "Review a directory change. Applying ends all staff sessions and grants."),
  reviewedCommand("admin", "Assign an administrator in local or IAM native mode."),
  reviewedCommand("superadmin", "Assign a superadmin in local or IAM native mode."),
  reviewedCommand("member", "Remove an explicit IAM native privilege."),
  reviewedCommand("enable", "Allow a disabled identity to receive a role again."),
];
