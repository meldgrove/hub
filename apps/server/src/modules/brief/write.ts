import { AGENDA_SOURCE_MODULES, orderAgenda } from "@hub/shared/api/agenda";
import { BRIEF_SOURCES, type BriefSource } from "@hub/shared/api/brief";
import { aiConnection, AiError, generateJson, type AiConnection } from "../../ai";
import { formatEntryRef } from "@hub/shared/api/logbook";
import { agendaWindow, readAgendaPart } from "../../agenda/read";
import { emailsOf, meetingsOf } from "../connections";
import { activeModules } from "../../core/modules";
import { dateIn, zoneOrUtc } from "../../core/time";
import { getDb } from "../../db/client";
import { logger } from "../../logger";
import { briefClient } from "./model";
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
  preferencesOf,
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

/** Never read excluded sources. Only selected sources that failed are reported. */
async function collectSources(person: BriefPerson, now: Date, selected: readonly BriefSource[]) {
  const active = await activeModules(getDb());
  if (!active.has("brief")) throw new AiError("unavailable", "Morning brief is off");
  const unread = new Set<BriefSource>();
  const used = new Set<BriefSource>();
  async function read<T>(
    source: BriefSource,
    load: () => Promise<{ state: string; items: T[] }>,
  ): Promise<T[]> {
    if (!selected.includes(source)) return [];
    if (active.has(AGENDA_SOURCE_MODULES[source])) {
      try {
        const part = await load();
        if (part.state === "ok") {
          if (part.items.length) used.add(source);
          return part.items;
        }
      } catch {
        logger.warn({ source }, "a brief source could not be read");
      }
    }
    unread.add(source);
    return [];
  }
  const window = agendaWindow(person, now, 0);
  const [meetings, emails, tasks, steps, reviews, decisions] = await Promise.all([
    read("calendar", () => meetingsOf(person, now)),
    read("gmail", () => emailsOf(person, { waitForAi: true })),
    read("notion", () => readAgendaPart("notion", person, window)),
    read("logbook", () => readAgendaPart("logbook", person, window)),
    read("handbook", () => readAgendaPart("handbook", person, window)),
    read("logbook", async () => ({ state: "ok", items: await newDecisions(person, now) })),
  ]);
  const agenda = orderAgenda([...tasks, ...steps, ...reviews], window.today);
  const sources: BriefSources = { meetings, emails, agenda, decisions };
  return { sources, unread: BRIEF_SOURCES.filter((source) => unread.has(source)), used: [...used] };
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
    const preferences = await preferencesOf(db, person.id);
    const selected = preferences.sources ?? BRIEF_SOURCES;
    if (!preferences.enabled || !selected.length) throw new AiError("unavailable", "Brief settings changed");
    const { sources, unread, used } = await collectSources(person, now, selected);
    const { data, refs, empty } = briefData(sources, context, preferences.emailPreviews);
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
      briefClient(connection, person.id, used, preferences.emailPreviews),
      briefRequest(data, context, connection.model),
      briefReplySchema(refs),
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
