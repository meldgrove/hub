import type { AgendaItem, AgendaSourceId } from "@hub/shared/api/agenda";
import type { SourceState } from "@hub/shared/api/overview";
import type { Locale } from "@hub/shared/locale";

/*
 * How a module adds to people's agenda (`docs/architecture.md`, Agenda): it
 * names an `AgendaSource` for each kind of thing it asks of people in its
 * `ServerModule`. The overview reads one source at a time, the morning
 * brief only the selected ones (`read.ts`).
 */

/** The person whose agenda is read. */
export type AgendaPerson = { id: string; timeZone: string | null; locale: Locale };

/** The days asked for, in the person's time zone. */
export type AgendaWindow = {
  now: Date;
  timeZone: string;
  /** Today (YYYY-MM-DD). */
  today: string;
  /** The last day asked for (YYYY-MM-DD), today or later. */
  until: string;
};

/** What a source found for the person. */
export type AgendaFound = {
  /** Optional marker for checking for changes without repeating the full read. */
  revision?: string;
  /** Whether the source could be read; sources in the Hub always can. */
  state: SourceState;
  /** Due until `window.until` (overdue ones too), and what waits without a date. */
  items: AgendaItem[];
  /** Open tasks left out: without a due date, or due later. */
  rest: number;
};

export type AgendaSource = {
  id: AgendaSourceId;
  /** Throws when the source fails, e.g. a provider that does not answer. */
  read(person: AgendaPerson, window: AgendaWindow): Promise<AgendaFound>;
};
