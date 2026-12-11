import { z } from "zod";
import type { ModuleId } from "./modules";
import { sourceStateSchema } from "./overview";

/*
 * The agenda: what waits for a person across the Hub, each with its day.
 * Every module offers its part (an agenda source); the overview shows the
 * part due today as "Needs you today" and the next 7 days as "Coming up",
 * and the morning brief reads today's part too.
 */

/** The agenda's sources, each from one module. */
export const AGENDA_SOURCES = ["logbook", "handbook", "projects", "notion", "gmail", "calendar"] as const;
export const agendaSourceSchema = z.enum(AGENDA_SOURCES);
export type AgendaSourceId = z.infer<typeof agendaSourceSchema>;

/** The module each source belongs to: the source is there while the module is active. */
export const AGENDA_SOURCE_MODULES: Record<AgendaSourceId, ModuleId> = {
  logbook: "logbook",
  handbook: "handbook",
  projects: "projects",
  notion: "connections",
  gmail: "connections",
  calendar: "connections",
};

/**
 * - step: a step of a process that waits for the person (a Logbook proposal)
 * - review: something others submitted for the person to review (a Handbook change set)
 * - task: a task assigned to the person
 * - email: an important unread email
 * - waiting: a task the person gave someone else ("Waiting for …")
 * - meeting: a meeting with others that needs the person: an invitation they have
 *   not answered (`action` "answer"), or open Projects tasks between them and
 *   someone invited (`count`)
 */
export const agendaKindSchema = z.enum(["step", "review", "task", "email", "waiting", "meeting"]);
export type AgendaKind = z.infer<typeof agendaKindSchema>;

export const agendaItemSchema = z.object({
  /** Unique within its source. */
  id: z.string(),
  source: agendaSourceSchema,
  kind: agendaKindSchema,
  /** The source's own kind of step, e.g. `feedback` in the Logbook; its web module names it. */
  action: z.string().nullable(),
  /** A number the action needs, e.g. how many questions are open, or a meeting's open tasks between you. */
  count: z.number().int().nullable(),
  title: z.string(),
  /** A short reference people use, e.g. `LB-12` or `T-4`. */
  ref: z.string().nullable(),
  /** Where it belongs: the project, the space, the Notion database, the sender. */
  context: z.string().nullable(),
  /** The day it is due (YYYY-MM-DD) in the person's time zone; null when it waits without a date. */
  due: z.iso.date().nullable(),
  /** When it arrived (emails, change sets) or starts (meetings; null all day), an ISO instant. */
  at: z.string().nullable(),
  /** Whom it waits for (kind `waiting`): the assignee's name. */
  waitingFor: z.string().nullable(),
  /** A path in the Hub (`/logbook/LB-12`) or the https address of the original. */
  url: z.string(),
  /** A short note, e.g. why the AI model picked an email. */
  note: z.string().nullable(),
});
export type AgendaItem = z.infer<typeof agendaItemSchema>;

/** The most days ahead the agenda reads. */
export const AGENDA_MAX_DAYS = 14;

export const agendaQuerySchema = z.object({
  /** Days after today to include: 0 for today only. */
  days: z.coerce.number().int().min(0).max(AGENDA_MAX_DAYS).default(0),
});
export type AgendaQuery = z.infer<typeof agendaQuerySchema>;

/** One source's part of a person's agenda. */
export const agendaPartSchema = z.object({
  source: agendaSourceSchema,
  /** Whether the source could be read (sources outside the Hub can be not connected). */
  state: sourceStateSchema,
  /** Today in the person's time zone (YYYY-MM-DD). */
  today: z.iso.date(),
  /** Due until the last day asked for (overdue ones too), and what waits without a date. */
  items: z.array(agendaItemSchema),
  /** Open tasks left out: without a due date, or due later. They are on My tasks. */
  rest: z.number().int(),
});
export type AgendaPart = z.infer<typeof agendaPartSchema>;

/** A date (YYYY-MM-DD) some days later (or earlier). */
export function plusDays(date: string, days: number): string {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

/**
 * Where an item stands on a day: overdue, due that day, waiting without a
 * date (steps and reviews; emails apart), or due later.
 */
export type AgendaStanding = "overdue" | "today" | "waiting" | "email" | "later";

export function standingOf(item: AgendaItem, today: string): AgendaStanding {
  if (item.due === null) return item.kind === "email" ? "email" : "waiting";
  if (item.due < today) return "overdue";
  return item.due === today ? "today" : "later";
}

const RANK: Record<AgendaStanding, number> = { overdue: 0, today: 1, waiting: 2, email: 3, later: 4 };

/**
 * The agenda in the order people work through it: overdue first (oldest
 * first), then due today, then what waits without a date, then emails
 * (newest first), then what is due later (soonest first). On the same day,
 * meetings come first, by their start.
 */
export function orderAgenda(items: readonly AgendaItem[], today: string): AgendaItem[] {
  return items
    .map((item) => ({ item, standing: standingOf(item, today) }))
    .sort((a, b) => {
      const rank = RANK[a.standing] - RANK[b.standing];
      if (rank !== 0) return rank;
      if (a.item.due !== b.item.due) return (a.item.due ?? "").localeCompare(b.item.due ?? "");
      if (a.standing === "email") return (b.item.at ?? "").localeCompare(a.item.at ?? "");
      const meeting = Number(b.item.kind === "meeting") - Number(a.item.kind === "meeting");
      if (meeting !== 0) return meeting;
      if (a.item.kind === "meeting" && a.item.at !== b.item.at) {
        return (a.item.at ?? "").localeCompare(b.item.at ?? "");
      }
      return a.item.title.localeCompare(b.item.title);
    })
    .map(({ item }) => item);
}
