import {
  AGENDA_SOURCE_MODULES,
  plusDays,
  type AgendaPart,
  type AgendaSourceId,
} from "@hub/shared/api/agenda";
import { activeModules, type ServerModule } from "../core/modules";
import { dateIn, zoneOrUtc } from "../core/time";
import { getDb } from "../db/client";
import type { AgendaPerson, AgendaSource, AgendaWindow } from "./source";

let registered: Map<AgendaSourceId, AgendaSource> | undefined;

/**
 * The modules' agenda sources. The module list (`modules/index.ts`) hands
 * them over when it loads, since code outside `modules/` does not import
 * modules.
 */
export function setAgendaSources(modules: readonly ServerModule[]) {
  registered = new Map(
    modules.flatMap((module) => (module.agenda ?? []).map((source) => [source.id, source] as const)),
  );
}

function sources(): Map<AgendaSourceId, AgendaSource> {
  if (!registered) throw new Error("The agenda has no sources: load modules/index.ts first");
  return registered;
}

/** Today and `days` more, in the person's time zone. */
export function agendaWindow(person: AgendaPerson, now: Date, days: number): AgendaWindow {
  const timeZone = zoneOrUtc(person.timeZone);
  const today = dateIn(now, timeZone);
  return { now, timeZone, today, until: plusDays(today, days) };
}

/** Whether a source is there: a module offers it, and that module is active. */
export async function agendaSourceActive(id: AgendaSourceId): Promise<boolean> {
  return sources().has(id) && (await activeModules(getDb())).has(AGENDA_SOURCE_MODULES[id]);
}

/** One source's part of the person's agenda. Throws when the source fails. */
export async function readAgendaPart(
  id: AgendaSourceId,
  person: AgendaPerson,
  window: AgendaWindow,
): Promise<AgendaPart> {
  const source = sources().get(id);
  if (!source) throw new Error(`No module offers the agenda source ${id}`);
  const found = await source.read(person, window);
  return { source: id, today: window.today, ...found };
}

/**
 * The person's agenda from every active source except `skip`, for code that
 * needs it whole, such as the morning brief. Sources that fail are listed
 * with their error instead.
 */
export async function readAgenda(
  person: AgendaPerson,
  window: AgendaWindow,
  skip: readonly AgendaSourceId[] = [],
): Promise<{ parts: AgendaPart[]; failed: { source: AgendaSourceId; error: unknown }[] }> {
  const active = await activeModules(getDb());
  const ids = [...sources().keys()].filter(
    (id) => active.has(AGENDA_SOURCE_MODULES[id]) && !skip.includes(id),
  );
  const results = await Promise.allSettled(ids.map((id) => readAgendaPart(id, person, window)));
  const parts: AgendaPart[] = [];
  const failed: { source: AgendaSourceId; error: unknown }[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") parts.push(result.value);
    else failed.push({ source: ids[index] as AgendaSourceId, error: result.reason });
  });
  return { parts, failed };
}
