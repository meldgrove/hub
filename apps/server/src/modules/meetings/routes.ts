import { Hono, type Context } from "hono";
import {
  calendarMeetingSchema,
  decisionInputSchema,
  logChangeSchema,
  logListQuerySchema,
  manualLogSchema,
  meetingSettingsInputSchema,
  meetingTaskInputSchema,
  transcriptChangeSchema,
} from "@hub/shared/api/meetings";
import type { UserPrincipal } from "../../auth/principal";
import { audit } from "../../core/audit";
import { dateIn, zoneOrUtc } from "../../core/time";
import { getDb } from "../../db/client";
import type { AppEnv } from "../../http/env";
import { forbidden, notFound } from "../../http/errors";
import { idParam, jsonBody, queryOf, requireAdmin, requireUser } from "../../http/middleware";
import { logFromCalendar, meetingsOverview, skipFromCalendar, unloggedMeetings } from "./calendar";
import {
  addDecision,
  addTask,
  changeLog,
  changeTranscript,
  createManualLog,
  deleteLog,
  dismissDraft,
  removeDecision,
  removeTask,
  useDraft,
  type Writer,
} from "./commands";
import { listLogs, logDetail } from "./queries";
import { internalDomains, meetingSettings, saveMeetingSettings } from "./settings";
import { suggest } from "./suggest";

/*
 * Meetings' API under /api/v1/meetings (docs/meetings.md). Every member
 * reads every log; the meeting's people of the Hub and whoever started the
 * log write in it (rules.ts).
 */

const router = new Hono<AppEnv>();

const writerOf = (principal: UserPrincipal): Writer => ({
  personId: principal.id,
  isAdmin: principal.role === "admin",
  app: null,
});
const personOf = (principal: UserPrincipal) => ({
  id: principal.id,
  timeZone: principal.timeZone,
  locale: principal.locale,
});

/** The overview's card: meetings to log, and today's series with open tasks. */
router.get("/meetings/overview", async (c) => {
  const principal = requireUser(c);
  return c.json(await meetingsOverview(getDb(), personOf(principal)));
});

/** The person's meetings of the last two weeks without a log. */
router.get("/meetings/unlogged", async (c) => {
  const principal = requireUser(c);
  return c.json(await unloggedMeetings(getDb(), personOf(principal)));
});

/** "Don't log": nobody is asked about this meeting again. */
router.post("/meetings/skips", async (c) => {
  const principal = requireUser(c);
  const { eventId } = await jsonBody(c, calendarMeetingSchema);
  await skipFromCalendar(getDb(), personOf(principal), eventId);
  return c.body(null, 204);
});

router.get("/meetings/logs", async (c) => {
  requireUser(c);
  return c.json(await listLogs(getDb(), queryOf(c, logListQuerySchema)));
});

/** A log written by hand. */
router.post("/meetings/logs", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, manualLogSchema);
  const db = getDb();
  return c.json(await createManualLog(db, writerOf(principal), input, await internalDomains(db)), 201);
});

/** The log of a meeting of the person's calendar: the existing one, or a new one. */
router.post("/meetings/logs/from-calendar", async (c) => {
  const principal = requireUser(c);
  const { eventId } = await jsonBody(c, calendarMeetingSchema);
  const log = await logFromCalendar(getDb(), personOf(principal), writerOf(principal), eventId);
  return c.json({ id: log.id }, log.created ? 201 : 200);
});

const viewerOf = (principal: UserPrincipal) => ({
  personId: principal.id,
  isAdmin: principal.role === "admin",
});

async function logOf(c: Context<AppEnv>, principal: UserPrincipal) {
  const log = await logDetail(getDb(), viewerOf(principal), idParam(c));
  if (!log) throw notFound("This meeting log does not exist");
  return log;
}

router.get("/meetings/logs/:id", async (c) => {
  const principal = requireUser(c);
  return c.json(await logOf(c, principal));
});

router.put("/meetings/logs/:id", async (c) => {
  const principal = requireUser(c);
  const change = await jsonBody(c, logChangeSchema);
  return c.json(await changeLog(getDb(), writerOf(principal), idParam(c), change));
});

router.put("/meetings/logs/:id/transcript", async (c) => {
  const principal = requireUser(c);
  const change = await jsonBody(c, transcriptChangeSchema);
  return c.json(await changeTranscript(getDb(), writerOf(principal), idParam(c), change));
});

router.delete("/meetings/logs/:id", async (c) => {
  const principal = requireUser(c);
  await deleteLog(getDb(), writerOf(principal), idParam(c));
  return c.body(null, 204);
});

router.post("/meetings/logs/:id/decisions", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, decisionInputSchema);
  return c.json(await addDecision(getDb(), writerOf(principal), idParam(c), input), 201);
});

router.delete("/meetings/logs/:id/decisions/:item", async (c) => {
  const principal = requireUser(c);
  await removeDecision(getDb(), writerOf(principal), idParam(c), idParam(c, "item"));
  return c.body(null, 204);
});

router.post("/meetings/logs/:id/tasks", async (c) => {
  const principal = requireUser(c);
  const input = await jsonBody(c, meetingTaskInputSchema);
  return c.json(await addTask(getDb(), writerOf(principal), idParam(c), input), 201);
});

router.delete("/meetings/logs/:id/tasks/:item", async (c) => {
  const principal = requireUser(c);
  await removeTask(getDb(), writerOf(principal), idParam(c), idParam(c, "item"));
  return c.body(null, 204);
});

router.post("/meetings/logs/:id/drafts/:item/use", async (c) => {
  const principal = requireUser(c);
  await useDraft(getDb(), writerOf(principal), idParam(c), idParam(c, "item"));
  return c.body(null, 204);
});

router.delete("/meetings/logs/:id/drafts/:item", async (c) => {
  const principal = requireUser(c);
  await dismissDraft(getDb(), writerOf(principal), idParam(c), idParam(c, "item"));
  return c.body(null, 204);
});

/** Decisions and tasks the AI model finds in the notes; nothing is added until a person confirms each. */
router.post("/meetings/logs/:id/suggestions", async (c) => {
  const principal = requireUser(c);
  const log = await logOf(c, principal);
  if (!log.canEdit) throw forbidden("Only the meeting's people and whoever started the log write in it");
  const people = log.attendees.flatMap((attendee) =>
    attendee.internal && attendee.personId ? [{ id: attendee.personId, name: attendee.name }] : [],
  );
  return c.json(
    await suggest(getDb(), {
      title: log.title,
      notes: log.notes,
      today: dateIn(new Date(), zoneOrUtc(principal.timeZone)),
      people,
      others: log.attendees.length - people.length,
      decisions: log.decisions.map((decision) => decision.text),
      tasks: log.tasks.map((task) => task.title),
    }),
  );
});

router.get("/meetings/settings", async (c) => {
  requireAdmin(c);
  return c.json(await meetingSettings(getDb()));
});

router.put("/meetings/settings", async (c) => {
  const principal = requireAdmin(c);
  const input = await jsonBody(c, meetingSettingsInputSchema);
  const db = getDb();
  await db.transaction(async (tx) => {
    await saveMeetingSettings(tx, input);
    await audit(tx, principal, {
      action: "meetings.settings_updated",
      entityType: "setting",
      entityId: "meetings",
      summary: `Meetings: domains ${input.internalDomains.join(", ") || "from the Hub's people"}; logs kept ${
        input.retentionMonths ? `${input.retentionMonths} months` : "until deleted"
      }`,
    });
  });
  return c.json(await meetingSettings(db));
});

export default router;
