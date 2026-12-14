import { useEffect, useMemo, useState } from "react";
import { useModules } from "@/app/modules";
import { useQuietSession } from "@/app/quiet-mode";
import { useTimeZone } from "@/hooks/use-me";
import { dayInZone } from "@/lib/format";
import { useMeetings, useNoDueFollowUps } from "@/modules/connections";
import { useMeetingsOverview } from "@/modules/meetings";
import { AGENDA_DAYS, useAgenda, useAgendaParts } from "./agenda-api";
import { findClearing, occupied, type Clearing } from "./clearing";
import { needsYouToday } from "./needs-you";

type Read = { day: string; busy: NonNullable<ReturnType<typeof occupied>> };

/** A failed/partial read breaks the comparison. Nothing survives leaving Overview. */
function useClearing(read: Read | null) {
  const [last, setLast] = useState<{ read: Read; gap: Clearing | null } | null>(null);
  useEffect(() => {
    const now = Date.now();
    setLast((previous) => {
      if (!read) return null;
      if (!previous || previous.read.day !== read.day) return { read, gap: null };
      if (previous.read === read) return previous;
      const gap = findClearing(previous.read.busy, read.busy, now);
      const old = previous.gap;
      const stillFree =
        old && old.end > now && !read.busy.some((slot) => slot.start < old.end && slot.end > old.start);
      return { read, gap: gap ?? (stillFree ? old : null) };
    });
  }, [read]);
  const gap = last?.gap;
  useEffect(() => {
    if (!gap) return;
    const timer = window.setTimeout(
      () => setLast((current) => (current?.gap === gap ? { ...current, gap: null } : current)),
      Math.max(0, gap.end - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [gap]);
  return gap && last.read === read && gap.end > Date.now() ? gap : null;
}

export function useDayMoments() {
  const [session] = useQuietSession();
  const modules = useModules();
  const enabled = modules.some((module) => module.id === "connections") && !session;
  const zone = useTimeZone();
  const day = dayInZone(zone);
  const meetings = useMeetings({ enabled, watch: enabled });
  const data =
    enabled && meetings.isSuccess && meetings.data.state === "ok" && meetings.data.completeDay === day
      ? meetings.data
      : null;
  const read = useMemo(() => {
    if (!data) return null;
    const busy = occupied(data.items);
    // A multi-day booking shouldn't turn into a claim about tomorrow.
    if (
      !busy ||
      busy.some(
        (slot) =>
          dayInZone(zone, new Date(slot.start)) !== day || dayInZone(zone, new Date(slot.end)) !== day,
      )
    )
      return null;
    return { day, busy };
  }, [data, day, zone]);
  // Cached data from an earlier visit is useful to display, but can't establish a change here.
  const gap = useClearing(meetings.isFetchedAfterMount ? read : null);
  const monday = read && !read.busy.length && new Date(day).getUTCDay() === 1;
  const parts = useAgendaParts();
  const agenda = useAgenda(monday ? parts : [], AGENDA_DAYS, { enabled: false });
  const crmClear = useNoDueFollowUps();
  const logs = useMeetingsOverview(false);
  const clearMonday =
    !!monday &&
    crmClear &&
    (!modules.some((module) => module.id === "meetings") ||
      (logs.isSuccess && logs.data.state === "ok" && !logs.data.toLog.length)) &&
    agenda.length > 0 &&
    agenda.every(
      (result) =>
        result.isSuccess &&
        result.data.state === "ok" &&
        result.data.today === day &&
        !result.data.items.some((item) => needsYouToday(item, day)),
    );
  const comingUp = !clearMonday || agenda.some((result) => result.data?.items.length);
  return { day, gap, clearMonday, comingUp };
}
