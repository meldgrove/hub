import { orderAgenda, type AgendaItem } from "@hub/shared/api/agenda";
import type { BriefSource } from "@hub/shared/api/brief";
import { aiClient, aiConnection, AiError, generateJson, type AiConnection } from "../../ai";
import { formatEntryRef } from "@hub/shared/api/logbook";
import { agendaWindow, readAgenda } from "../../agenda/read";
import { emailsOf, meetingsOf } from "../connections";
import { moduleActive } from "../../core/modules";
import { dateIn, zoneOrUtc } from "../../core/time";
import { getDb } from "../../db/client";
import { logger } from "../../logger";
import { listDecisionsSince } from "../logbook";
import {
  briefData,
  briefFromReply,
  briefReplySchema,
  briefRequest,
  type BriefDecision,
  type BriefSources,
} from "./prompt";
import {
  claimBrief,
  failBrief,
  finishBrief,
  lastBriefBefore,
  type BriefClaim,
  type BriefPerson,
} from "./store";

/** Without an earlier brief, decisions of the last three days are new. */
const FIRST_BRIEF_DAYS = 3;

/** Decisions decided or logged since the person's last brief (before today's), large ones first. */
export async function newDecisions(person: BriefPerson, now: Date): Promise<BriefDecision[]> {
  const db = getDb();
  const today = dateIn(now, zoneOrUtc(person.timeZone));
  const since =
    (await lastBriefBefore(db, person.id, today)) ??
    new Date(now.getTime() - FIRST_BRIEF_DAYS * 24 * 60 * 60_000);
  const rows = await listDecisionsSince(db, since);
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    summary: row.summary,
    impact: row.impact,
    team: row.team,
    url: `/logbook/${formatEntryRef(row.number)}`,
  }));
}

/** States in which a source counts as unread: the person has it, but it could not be read. */
const UNREAD_STATES = new Set(["reconnect", "missing_permission"]);

/**
 * What waits for the person today, as "Needs you today" shows it: steps,
 * reviews and tasks due today or overdue. Emails come on their own. Notion
 * failing leaves its tasks out (unread); the Hub's own sources failing
 * fails the brief, which is tried again.
 */
async function agendaToday(person: BriefPerson, now: Date, unread: Set<BriefSource>): Promise<AgendaItem[]> {
  const window = agendaWindow(person, now, 0);
  // Emails and meetings it reads itself; invitations of later days are not today's.
  const { parts, failed } = await readAgenda(person, window, ["gmail", "calendar"]);
  for (const { source, error } of failed) {
    if (source !== "notion") throw error;
    logger.warn({ err: error, source }, "a brief source could not be read");
    unread.add("notion");
  }
  for (const part of parts)
    if (part.source === "notion" && UNREAD_STATES.has(part.state)) unread.add("notion");
  // What the person waits for from others is not theirs to do.
  return orderAgenda(
    parts.flatMap((part) => part.items.filter((item) => item.kind !== "waiting")),
    window.today,
  );
}

/** Reads the person's day for the brief. An account that fails is left out and listed as unread. */
export async function collectSources(
  person: BriefPerson,
  now: Date,
): Promise<{ sources: BriefSources; unread: BriefSource[] }> {
  const unread = new Set<BriefSource>();
  const attempt = async <T extends { state: string; items: unknown[] }>(
    source: BriefSource,
    read: () => Promise<T>,
    empty: T,
  ): Promise<T> => {
    try {
      const result = await read();
      if (UNREAD_STATES.has(result.state)) unread.add(source);
      return result;
    } catch (error) {
      logger.warn({ err: error, source }, "a brief source could not be read");
      unread.add(source);
      return empty;
    }
  };
  // Decisions only while the Logbook is active (the brief itself needs Connections).
  const logbook = await moduleActive(getDb(), "logbook");
  const [meetings, emails, agenda, decisions] = await Promise.all([
    attempt("google", () => meetingsOf(person, now), { state: "ok", items: [] }),
    // The worker can wait for the model to pick the important emails.
    attempt("google", () => emailsOf(person, { waitForAi: true }), {
      state: "ok",
      items: [],
      pickedBy: "gmail",
    }),
    agendaToday(person, now, unread),
    // The Hub's own database: a failure fails the brief, which is tried again.
    logbook ? newDecisions(person, now) : [],
  ]);
  return {
    sources: { meetings: meetings.items, emails: emails.items, agenda, decisions },
    unread: [...unread],
  };
}

/** Writes a claimed brief. Never throws: a failure is stored with its reason. */
export async function fillBrief(
  claim: BriefClaim,
  person: BriefPerson,
  connection: AiConnection,
  now = new Date(),
) {
  const db = getDb();
  try {
    const timeZone = zoneOrUtc(person.timeZone);
    const context = { locale: person.locale, timeZone, now };
    const { sources, unread } = await collectSources(person, now);
    const { data, refs, empty } = briefData(sources, context);
    if (empty) {
      // Nothing to write about: no model call.
      await finishBrief(db, claim, {
        summary: "",
        points: [],
        unread,
        model: null,
        inputTokens: 0,
        outputTokens: 0,
      });
      return "written" as const;
    }
    const reply = await generateJson(
      aiClient(connection),
      briefRequest(data, context, connection.model),
      briefReplySchema,
    );
    await finishBrief(db, claim, {
      ...briefFromReply(reply.value, refs),
      unread,
      model: connection.model,
      inputTokens: reply.inputTokens,
      outputTokens: reply.outputTokens,
    });
    return "written" as const;
  } catch (error) {
    if (error instanceof AiError)
      logger.warn({ code: error.code, briefId: claim.id }, "writing a brief failed");
    else logger.error({ err: error, briefId: claim.id }, "writing a brief failed");
    await failBrief(db, claim, error instanceof AiError ? error.code : "internal").catch((failure: unknown) =>
      logger.error({ err: failure, briefId: claim.id }, "storing a failed brief failed"),
    );
    return "failed" as const;
  }
}

/**
 * Writes today's brief for the person, unless it is being written or done
 * (`rewrite` replaces a finished one). Returns null when nothing was started.
 */
export async function writeBrief(
  person: BriefPerson,
  options: { now?: Date; rewrite?: boolean } = {},
): Promise<"written" | "failed" | null> {
  const db = getDb();
  const connection = await aiConnection(db);
  if (!connection) return null;
  const now = options.now ?? new Date();
  const claim = await claimBrief(db, person.id, dateIn(now, zoneOrUtc(person.timeZone)), options);
  if (!claim) return null;
  return fillBrief(claim, person, connection, now);
}

const running = new Set<Promise<unknown>>();

/** Starts `writeBrief` without waiting for it (the button on the overview). */
export async function startBrief(person: BriefPerson, options: { rewrite?: boolean } = {}): Promise<boolean> {
  const db = getDb();
  const connection = await aiConnection(db);
  if (!connection) return false;
  const now = new Date();
  const claim = await claimBrief(db, person.id, dateIn(now, zoneOrUtc(person.timeZone)), options);
  if (!claim) return false;
  const job = fillBrief(claim, person, connection, now).finally(() => running.delete(job));
  running.add(job);
  return true;
}

/** Tests and shutdown: waits for the briefs started with `startBrief`. */
export async function settleBriefs() {
  await Promise.all([...running]);
}
