import { formatEntryRef } from "@hub/shared/api/logbook";
import type { AgendaSource } from "../../agenda/source";
import { getDb } from "../../db/client";
import { getMyTasks } from "./view";

/**
 * The steps of the consent process that wait for the person (as on My
 * tasks): on their deadline day, or waiting when they have none.
 */
export const logbookAgenda: AgendaSource = {
  id: "logbook",
  async read(person, window) {
    const tasks = await getMyTasks(getDb(), person.id, window.now);
    const items = tasks
      .filter((task) => task.due === null || task.due <= window.until)
      .map((task) => {
        const ref = formatEntryRef(task.number);
        return {
          id: task.key,
          source: "logbook" as const,
          kind: "step" as const,
          action: task.kind,
          count: task.count,
          title: task.title,
          ref,
          context: null,
          due: task.due,
          at: null,
          waitingFor: null,
          url: `/logbook/${ref}`,
          note: null,
        };
      });
    return { state: "ok", items, rest: 0 };
  },
};
