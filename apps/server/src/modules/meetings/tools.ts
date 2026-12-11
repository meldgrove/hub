import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { NOTES_MAX } from "@hub/shared/api/meetings";
import { withActivity } from "../../agents/activity";
import { failure, ok, READ, type ModuleTools, type ToolContext } from "../../agents/mcp/tools";
import { getDb } from "../../db/client";
import { AppError } from "../../http/errors";
import { documentUrl } from "../../knowledge/search";
import { logFromCalendar, meetingsOverview } from "./calendar";
import { addDraft, logPath, type Writer } from "./commands";
import { findLogs, logDetail } from "./queries";

/*
 * Meetings' tools for AI apps (MCP). Apps read the logs every member reads
 * and draft notes for the person's meetings; the draft waits in the log
 * until one of the meeting's people uses it. Apps never add decisions or
 * tasks: a person confirms those in the Hub.
 */

const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const idArg = z.uuid().describe("The log's id, from list_meeting_logs");

async function answer<T>(
  context: ToolContext,
  entry: { action: string; query: string | null },
  run: () => Promise<T>,
  count: (value: T) => number,
  respond: (value: T) => Record<string, unknown>,
) {
  try {
    return ok(respond(await withActivity(context.agent, entry, run, count)));
  } catch (error) {
    if (error instanceof AppError) return failure(error.message);
    throw error;
  }
}

function register(server: McpServer, context: ToolContext) {
  const db = getDb();
  const { user, clientName } = context.agent;
  const viewer = { personId: user.id, isAdmin: user.role === "admin" };
  const writer: Writer & { app: string } = { ...viewer, app: clientName || "AI app" };
  const person = { id: user.id, timeZone: user.timeZone, locale: user.locale };

  server.registerTool(
    "list_meeting_logs",
    {
      title: "List meeting logs",
      description:
        "Lists the organization's meeting logs, the latest meeting first, optionally those whose title or notes contain words. Returns id, title, start and url. Read one with get_meeting_log.",
      inputSchema: {
        query: z.string().trim().max(200).optional().describe("Words in the title or notes"),
        limit: z.number().int().min(1).max(100).optional().describe("Most logs (default 20)"),
      },
      annotations: READ,
    },
    ({ query, limit }) =>
      answer(
        context,
        { action: "list_meeting_logs", query: query ?? null },
        () => findLogs(db, query || undefined, limit ?? 20),
        (logs) => logs.length,
        (logs) => ({
          logs: logs.map((log) => ({
            id: log.id,
            title: log.title,
            start: log.startsAt.toISOString(),
            url: documentUrl(logPath(log.id)),
          })),
        }),
      ),
  );

  server.registerTool(
    "get_meeting_log",
    {
      title: "Open a meeting log",
      description:
        "Opens one meeting log: title, start and end, its people (internal: from the organization), the notes, decisions and tasks (owner, done), whether it has a transcript, and the previous log of the same series with its open tasks. Ask for the transcript (plain text, can be long) with transcript: true.",
      inputSchema: {
        log: idArg,
        transcript: z.boolean().optional().describe("Also return the meeting's transcript"),
      },
      annotations: READ,
    },
    ({ log: id, transcript: withTranscript }) =>
      answer(
        context,
        { action: "get_meeting_log", query: id },
        async () => {
          const log = await logDetail(db, viewer, id);
          if (!log) throw new AppError(404, "not_found", `There is no meeting log ${id}.`);
          return log;
        },
        () => 1,
        (log) => ({
          id: log.id,
          title: log.title,
          start: log.startsAt,
          end: log.endsAt,
          people: log.attendees.map((attendee) => ({ name: attendee.name, internal: attendee.internal })),
          notes: log.notes,
          has_transcript: log.transcript !== "",
          ...(withTranscript ? { transcript: log.transcript } : {}),
          decisions: log.decisions.map((decision) => decision.text),
          tasks: log.tasks.map((task) => ({
            title: task.title,
            owner: task.assignee?.name ?? null,
            due_date: task.dueDate,
            done: task.done,
          })),
          previous: log.previous
            ? {
                id: log.previous.id,
                start: log.previous.startsAt,
                open_tasks: log.previous.tasks.map((task) => ({
                  title: task.title,
                  owner: task.assignee?.name ?? null,
                })),
              }
            : null,
          can_draft: log.canEdit,
          url: documentUrl(logPath(log.id)),
        }),
      ),
  );

  server.registerTool(
    "list_meetings_to_log",
    {
      title: "List meetings to log",
      description:
        "Lists the signed-in person's meetings of the last two working days whose log is not written yet (from their Google calendar). Returns event_id, title, start, end and log_id when a log was started.",
      inputSchema: {},
      annotations: READ,
    },
    () =>
      answer(
        context,
        { action: "list_meetings_to_log", query: null },
        () => meetingsOverview(db, person),
        (overview) => overview.toLog.length,
        (overview) => ({
          calendar: overview.state,
          meetings: overview.toLog.map((meeting) => ({
            event_id: meeting.eventId,
            title: meeting.title,
            start: meeting.start,
            end: meeting.end,
            log_id: meeting.logId,
          })),
        }),
      ),
  );

  server.registerTool(
    "draft_meeting_notes",
    {
      title: "Draft meeting notes",
      description:
        "Adds notes you drafted (e.g. from a note-taker's summary) to a meeting log, as this app for the signed-in person. Give the log (log) or a meeting of their calendar (event_id from list_meetings_to_log); a meeting without a log gets one. The draft waits in the log until one of the meeting's people uses or dismisses it. Plain text or Markdown.",
      inputSchema: {
        log: idArg.optional(),
        event_id: z
          .string()
          .trim()
          .min(1)
          .max(1024)
          .optional()
          .describe("A meeting of the person's calendar"),
        text: z.string().trim().min(1).max(NOTES_MAX),
      },
      annotations: WRITE,
    },
    ({ log, event_id: eventId, text }) =>
      answer(
        context,
        { action: "draft_meeting_notes", query: log ?? eventId ?? null },
        async () => {
          if (!log && !eventId) throw new AppError(400, "bad_request", "Give the log or the event_id.");
          const id = log ?? (await logFromCalendar(db, person, writer, eventId!)).id;
          await addDraft(db, writer, id, text);
          return id;
        },
        () => 1,
        (id) => ({ log_id: id, url: documentUrl(logPath(id)) }),
      ),
  );
}

export const meetingsTools: ModuleTools = {
  instructions:
    "Meetings: list_meeting_logs and get_meeting_log read the organization's meeting logs (notes, decisions, tasks). list_meetings_to_log shows the signed-in person's recent meetings that wait for their log; draft_meeting_notes adds your draft of the notes, which one of the meeting's people then uses or dismisses in the Hub. You cannot add decisions or tasks to a log: tell the person what you found, and they add them in the Hub. Link every log you drafted for.",
  register,
};
