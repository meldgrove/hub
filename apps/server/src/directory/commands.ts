import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { roleSchema } from "@hub/shared/roles";
import { localAssignmentSchema } from "@hub/shared/api/users";
import { audit } from "../core/audit";
import type { Command } from "../core/modules";
import { deleteSetting, getSetting, putSetting } from "../core/settings";
import { getDb, type Tx } from "../db/client";
import {
  accounts,
  auditLog,
  sessions,
  settings,
  switcherPairs,
  teams,
  userTeams,
  users,
  verifications,
} from "../db/schema";
import { badRequest, conflict } from "../http/errors";
import {
  AUTHORITY,
  PILOT_ROSTER,
  configuredAuthority,
  currentStaff,
  requireAuthority,
  rosterAccess,
  revokeStaff,
} from "./access";
import { assignLocal, localTeamKey } from "./local";
import { nativeStatus, revokeNative } from "./native";
import { readRoster } from "./pilot";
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
const bundledSubject = z.string().regex(/^\d{1,32}$/);
const deferredMembers = "iam_deferred_members";
const bundledMapping = mapping.extend({
  people: z.array(
    transfer.extend({
      to: bundledSubject.nullable(),
      defer: z.literal(true).optional(),
      role: roleSchema.nullable(),
      disabled: z.boolean(),
      teams: z.array(z.uuid()),
    }),
  ),
  teams: z.array(transfer.extend({ name: z.string(), active: z.boolean() })),
});
const individual = z.strictObject({ target: authority, id: z.uuid(), subject, reviewed: z.literal(true) });

const invitation = individual.extend({ from: subject, subject: bundledSubject });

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
async function bundleDraft(tx: Tx, { source, target, people, teams }: State) {
  const previous = authority.omit({ app: true, pilot: true, bundled: true }).safeParse(source);
  if (
    !previous.success ||
    previous.data.mode === "native" ||
    !target.bundled ||
    target.mode !== "local" ||
    previous.data.issuer === target.issuer
  )
    throw conflict("Use a pinned external copy and the new bundled IAM settings");
  if (!people.some((person) => person.role === "superadmin" && !person.disabled))
    throw conflict("Review an enabled source superadmin before transferring access");
  const [mismatch] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(
      and(eq(accounts.providerId, "oidc"), sql`${accounts.accountId} is distinct from ${users.directoryId}`),
    )
    .limit(1);
  if (mismatch) throw conflict("An OIDC account disagrees with its source subject");
  const roleSource = { keycloak: "directory", oidc: "sign_in", local: "local" }[previous.data.mode];
  const memberships = Object.groupBy(
    await tx.select().from(userTeams).orderBy(userTeams.teamId),
    (row) => row.userId,
  );
  const active = new Map<string, string>();
  for (const team of teams) {
    if (!team.active) continue;
    if (
      team.name.trim() !== team.name ||
      !localAssignmentSchema.shape.teams.element.safeParse(team.name).success
    )
      throw conflict("Check the active team names before switching to local assignments");
    active.set(team.id, team.name);
  }
  return {
    source,
    target,
    people: people.map(({ id, from, disabled, role, source, lastCheck, privilege }) => {
      const ids = (memberships[id] ?? []).map((row) => row.teamId);
      if (
        role &&
        !disabled &&
        ((!lastCheck && roleSource !== "local") ||
          source !== roleSource ||
          privilege ||
          !subject.safeParse(from).success ||
          !localAssignmentSchema.safeParse({
            subject: from,
            role,
            teams: ids.filter((id) => active.has(id)).map((id) => active.get(id)),
          }).success)
      )
        throw conflict("Check the source role, subject and teams before transfer");
      return { id, from, role, disabled, teams: ids, to: null, reviewed: false };
    }),
    teams: teams.map((team) => ({
      ...team,
      to: team.active ? localTeamKey(team.name) : null,
      reviewed: false,
    })),
  };
}

export async function bundleTemplate() {
  return getDb().transaction(async (tx) => bundleDraft(tx, await inventory(tx)));
}

// A reviewed map pre-creates empty OIDC accounts and its audit event in
// one transaction. Compare the database timestamps without rounding to JS dates.
async function unusedMemberAccount(tx: Tx, id: string) {
  const rows = await tx
    .select({
      id: accounts.id,
      mapped: sql<boolean>`
        ${accounts.providerId} = 'oidc' and ${accounts.accountId} = ${users.directoryId}
        and ${accounts.updatedAt} = ${accounts.createdAt}
        and row(${accounts.accessToken}, ${accounts.refreshToken}, ${accounts.idToken},
                ${accounts.accessTokenExpiresAt}, ${accounts.refreshTokenExpiresAt},
                ${accounts.password}, ${accounts.scope}) is null
        and exists (
          select 1 from ${auditLog}
          where ${auditLog.createdAt} = ${accounts.createdAt}
            and ${auditLog.action} = 'staff.reviewed' and ${auditLog.entityType} = 'directory'
            and ${auditLog.entityId} is null and ${auditLog.actorUserId} is null and ${auditLog.actorEmail} is null
            and ${auditLog.summary} ~ '^Operator applied map [(][0-9a-f]{16}[)]$'
        )`,
    })
    .from(users)
    .leftJoin(accounts, eq(accounts.userId, users.id))
    .where(
      and(
        eq(users.id, id),
        isNull(users.lastSignInAt),
        sql`not exists (select 1 from ${sessions} where ${sessions.userId} = ${users.id})`,
      ),
    )
    .limit(2);
  const [row] = rows;
  if (!row || rows.length !== 1 || (row.id !== null && !row.mapped))
    throw conflict("Verify the existing sign-in before transfer");
  return row.id;
}

async function reviewBundle(tx: Tx, state: State, input: unknown) {
  const plan = bundledMapping.safeParse(input);
  if (!plan.success) throw badRequest("Review every identity, role, team and membership");
  // A reviewer can assign a subject or explicitly defer a never-used directory member.
  const draft = await bundleDraft(tx, state);
  const review = plan.data;
  if (
    !isDeepStrictEqual(draft, {
      ...review,
      people: review.people.map(({ defer: _defer, ...person }) => ({ ...person, to: null, reviewed: false })),
      teams: review.teams.map((team) => ({ ...team, reviewed: false })),
    })
  )
    throw conflict("Repeat the inventory. The source or bundled settings or assignments changed.");
  const roster = await readRoster().catch(() => {
    throw conflict("Cannot verify the current bundled IAM roster");
  });
  const revisions: string[] = [];
  const deferred: Record<string, string> = {};
  const deferredAccounts: (string | null)[] = [];
  for (const person of review.people) {
    if (person.defer) {
      if (
        draft.source?.mode !== "keycloak" ||
        person.disabled ||
        person.role !== "member" ||
        !person.from ||
        person.to !== null
      )
        throw conflict("Only an unassigned Keycloak member can wait for an invitation");
      deferredAccounts.push(await unusedMemberAccount(tx, person.id));
      deferred[person.id] = person.from;
      continue;
    }
    if (person.disabled || !person.role) {
      if (person.to !== null) throw conflict("Leave denied identities unassigned");
      continue;
    }
    const revision = person.to && roster.subjects[person.to];
    if (!person.to || !revision) throw conflict("Verify every active subject and approve Hub access in IAM");
    if (person.role !== "member" && (await nativeStatus(person.to, revision, undefined, true)) !== "active")
      throw conflict("Confirm protected IAM recovery for every administrator");
    revisions.push(revision);
  }
  return { review, roster, revisions, deferred, deferredAccounts };
}

type Replacement =
  { review: z.infer<typeof mapping>; roster?: never } | Awaited<ReturnType<typeof reviewBundle>>;

async function replace(tx: Tx, state: State, replacement: Replacement, apply: boolean) {
  const { review: plan, roster } = replacement;
  if (!roster && (plan.source?.bundled || plan.target.bundled))
    throw conflict(
      "Bundled IAM requires a fresh installation or a reviewed external copy with people bundle",
    );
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
  if (roster) await tx.delete(switcherPairs);
  await tx.delete(accounts).where(eq(accounts.providerId, "oidc"));
  await tx
    .update(users)
    .set({ directoryId: null, role: null, roleSource: null, roleCheckedAt: null, updatedAt: sql`now()` });
  const keepLocal = !!roster || (plan.source?.mode === "local" && plan.target.mode === "local");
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
    const role = keepLocal && !disabled && (roster || person.source === "local") ? person.role : null;
    await tx
      .update(users)
      .set({
        ...(roster && { nativeRights: null }),
        staffDisabled: disabled,
        directoryId: newSubject,
        role,
        roleSource: role ? "local" : null,
      })
      .where(eq(users.id, person.id));
    if (!role && keepLocal) await tx.delete(userTeams).where(eq(userTeams.userId, person.id));
    if (newSubject)
      await tx
        .insert(accounts)
        .values({ id: randomUUID(), providerId: "oidc", accountId: newSubject, userId: person.id });
  }
  await deleteSetting(tx, "directory");
  if (replacement.roster) {
    await putSetting(tx, PILOT_ROSTER, replacement.roster);
    if (Object.keys(replacement.deferred).length) await putSetting(tx, deferredMembers, replacement.deferred);
    else await deleteSetting(tx, deferredMembers);
  }
  await putSetting(tx, AUTHORITY, plan.target);
}

// An invitation can only bind a specifically deferred record. A matching email or a
// previously blocked account is never sufficient. Local access is assigned separately.
async function reviewInvitation(tx: Tx, state: State, input: unknown) {
  await requireAuthority(tx);
  const review = invitation.safeParse(input);
  if (
    !review.success ||
    !state.target.bundled ||
    state.target.mode !== "local" ||
    !isDeepStrictEqual(review.data.target, state.target)
  )
    throw badRequest("Review the bundled target, local ID, old subject and new subject");
  const { id, from, subject: sub } = review.data;
  const pending = await getSetting(tx, deferredMembers);
  const person = state.people.find((p) => p.id === id);
  if (!pending || pending[id] !== from || !person?.disabled || person.role || person.from || person.privilege)
    throw conflict("This account is not awaiting an invitation");
  const [linked] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(or(eq(accounts.userId, id), and(eq(accounts.providerId, "oidc"), eq(accounts.accountId, sub))))
    .limit(1);
  if (linked || state.people.some((p) => p.from === sub))
    throw conflict("This identity already has a binding");
  const roster = await readRoster().catch(() => {
    throw conflict("Cannot verify the current bundled IAM roster");
  });
  const revision = roster.subjects[sub];
  if (!revision) throw conflict("Verify the owner and grant Hub sign-in in IAM first");
  const [ready] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, id), isNull(users.lastSignInAt), rosterAccess(sub, revision)));
  if (!ready || (await nativeStatus(sub, revision)) !== "active")
    throw conflict("Check the account and wait for the current IAM approval");
  return { id, sub, revision, pending };
}

type Operation =
  "bundle-link" | "bundle-first" | "bundle" | "map" | "admin" | "superadmin" | "member" | "enable";

/** Read and apply under the same locks. A changed input or database invalidates the dry run. */
export async function staffOperation(operation: Operation, input: unknown, digest?: string) {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hub.directory_sync'))`);
    if (operation === "bundle") {
      if (digest !== undefined) {
        // A quiet database is necessary, but cannot prove that the URL points to a copy.
        const clients = await tx.execute(sql`
          select 1 from pg_stat_activity
          where datname = current_database() and pid <> pg_backend_pid()
            and (backend_type = 'client backend' or backend_type is null)
          limit 1
        `);
        if (clients.rows.length) throw conflict("Use an offline copy and close other database clients");
      }
    }
    if (operation === "bundle" || operation === "bundle-link") {
      // Match the worker's lock order. No poll or sign-in can overtake this review.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hub.iam_pilot'))`);
      await tx.select({ key: settings.key }).from(settings).where(eq(settings.key, AUTHORITY)).for("update");
    }
    await tx.execute(sql`lock table users, accounts, teams, user_teams in share row exclusive mode`);
    const state = await inventory(tx);
    const bundle = operation === "bundle" ? await reviewBundle(tx, state, input) : undefined;
    const link = operation === "bundle-link" ? await reviewInvitation(tx, state, input) : undefined;
    let first;
    if (operation === "bundle-first") {
      const review = z.strictObject({ subject: z.string().regex(/^\d{1,32}$/) }).safeParse(input);
      if (
        !review.success ||
        !state.target.bundled ||
        state.target.mode !== "local" ||
        state.people.some((p) => p.role !== null)
      )
        throw conflict("Use a new bundled Hub with no assigned roles");
      await requireAuthority(tx);
      const person = state.people.find((p) => p.from === review.data.subject);
      if (!person || person.disabled)
        throw conflict("Approve this subject in IAM and attempt Hub sign-in first");
      const roster = await readRoster();
      const revision = roster.subjects[review.data.subject];
      if (!revision || (await nativeStatus(review.data.subject, revision, undefined, true)) !== "active")
        throw conflict("Confirm protected IAM recovery for the first superadmin");
      first = { id: person.id, subject: review.data.subject, target: state.target, revision };
    }
    const checksum = createHash("sha256")
      .update(
        JSON.stringify({
          operation,
          state,
          input,
          revisions: bundle?.revisions,
          deferredAccounts: bundle?.deferredAccounts,
          first,
          linkRevision: link?.revision,
        }),
      )
      .digest("hex");
    const apply = digest !== undefined;
    if (apply && checksum !== digest) throw conflict("Repeat the dry run. The review does not match.");
    let id: string | undefined;
    if (link) {
      id = link.id;
      if (apply) {
        await revokeStaff(tx, [id]);
        await tx
          .update(users)
          .set({ directoryId: link.sub, staffDisabled: false, updatedAt: sql`now()` })
          .where(eq(users.id, id));
        await tx.insert(accounts).values({ providerId: "oidc", accountId: link.sub, userId: id });
        delete link.pending[id];
        if (Object.keys(link.pending).length) await putSetting(tx, deferredMembers, link.pending);
        else await deleteSetting(tx, deferredMembers);
      }
    } else if (first) {
      id = first.id;
      if (apply) await assignLocal(tx, null, id, { role: "superadmin", subject: first.subject, teams: [] });
    } else if (bundle) {
      await replace(tx, state, bundle, apply);
    } else if (operation === "map") {
      const plan = mapping.safeParse(input);
      if (!plan.success || !isDeepStrictEqual(plan.data.target, state.target))
        throw badRequest("Check the target and review every identity and team");
      await replace(tx, state, { review: plan.data }, apply);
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
    return {
      applied: apply,
      operation,
      checksum,
      ...(first && { first }),
      people: state.people.length,
      teams: state.teams.length,
    };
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
  {
    name: "bundle-inventory",
    usage: "",
    summary: "Write a private external role and membership review for a bundled IAM transfer.",
    async run(args, print) {
      if (args.length) throw badRequest("Inventory takes no arguments");
      print(JSON.stringify(await bundleTemplate(), null, 2));
    },
  },
  reviewedCommand("bundle-link", "Link a deferred member to a verified IAM subject without granting a role."),
  reviewedCommand("bundle-first", "Review the first bundled superadmin by verified subject."),
  reviewedCommand("bundle", "Transfer reviewed external assignments to bundled IAM on an offline copy."),
  reviewedCommand("map", "Review a directory change. Applying ends all staff sessions and grants."),
  reviewedCommand("admin", "Assign an administrator in local or IAM native mode."),
  reviewedCommand("superadmin", "Assign a superadmin in local or IAM native mode."),
  reviewedCommand("member", "Remove an explicit IAM native privilege."),
  reviewedCommand("enable", "Allow a disabled identity to receive a role again."),
];
