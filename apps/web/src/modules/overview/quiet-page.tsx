import { useEffect, useId, useState, type ReactNode } from "react";
import { TreePine } from "lucide-react";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent } from "@meldgrove/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@meldgrove/ui/dialog";
import { Input } from "@meldgrove/ui/input";
import { Label } from "@meldgrove/ui/label";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { useModules } from "@/app/modules";
import { QuietDayContext, useQuietSession, type QuietSession } from "@/app/quiet-mode";
import { useTimeZone } from "@/hooks/use-me";
import { useT } from "@/i18n";
import { dayInZone, useFormatter } from "@/lib/format";
import { NextMeeting, useMeetings } from "@/modules/connections";
import { Lake } from "@/components/lake";
import { quietMessages } from "./quiet-messages";

const MINUTE = 60_000;
const PREP = 5 * MINUTE;

function Intention({
  value,
  onChange,
  compact = false,
}: {
  value: string;
  onChange: (text: string) => void;
  compact?: boolean;
}) {
  const t = useT(quietMessages);
  const id = useId();
  return (
    <div className="grid gap-2">
      <Label className={compact ? "sr-only" : undefined} htmlFor={id}>
        {t("intention")}
      </Label>
      <Input
        id={id}
        aria-describedby={id + "-privacy"}
        placeholder={t("placeholder")}
        autoComplete="off"
        maxLength={160}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={id + "-privacy"} className={compact ? "sr-only" : "text-muted-foreground text-xs"}>
        {t("privacy")}
      </p>
    </div>
  );
}

/** Share the meetings cache with Overview. Only watch it while the picker or the timer is visible. */
function useQuietCalendar(startedAt?: number) {
  const t = useT(quietMessages);
  const calendar = useModules().some((module) => module.id === "connections");
  const meetings = useMeetings({ enabled: calendar, watch: calendar });
  const readable = calendar && meetings.isSuccess && meetings.data.state === "ok";
  const now = Date.now();
  // Events are sorted by start. Catch a new meeting even if it has already
  // started while the tab was asleep. Never infer a gap from a failed read.
  const next = readable
    ? meetings.data.items.find(
        (meeting) =>
          !meeting.allDay && Date.parse(meeting.start) > (startedAt ?? now) && Date.parse(meeting.end) > now,
      )
    : undefined;
  const limit = next ? Date.parse(next.start) - PREP : Infinity;

  const calendarNotice =
    calendar && !readable ? (
      <p className="text-sm text-muted-foreground" role="status">
        {t(meetings.isLoading ? "checking" : "unavailable")}
      </p>
    ) : null;
  return { next, limit, calendarNotice, now };
}

function QuietOptions({ onStart }: { onStart: (value: QuietSession) => void }) {
  const t = useT(quietMessages);
  const format = useFormatter();
  const [draft, setDraft] = useState("");
  const { next, limit, calendarNotice, now } = useQuietCalendar();
  // Keep the choices accurate if the dialog stays open as a meeting approaches.
  const [, updateClock] = useState(0);
  useEffect(() => {
    if (!next) return;
    const timer = window.setInterval(() => updateClock(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [next]);

  function start(minutes?: number) {
    const startedAt = Date.now();
    const until = minutes ? Math.min(startedAt + minutes * MINUTE, limit) : limit;
    if (until <= startedAt || !Number.isFinite(until)) {
      updateClock(startedAt);
      return;
    }
    onStart({ startedAt, until, intention: draft.trim() });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("choose")}</DialogTitle>
        <DialogDescription>{t("about")}</DialogDescription>
      </DialogHeader>
      {limit > now && <Intention value={draft} onChange={setDraft} />}
      {calendarNotice}
      {next && (
        <p className="text-sm">{limit <= now ? t("soon") : t("buffer", { time: format.time(next.start) })}</p>
      )}
      {limit > now && (
        <div role="group" aria-label={t("choose")} className="flex flex-wrap gap-2">
          {next && (
            <Button onClick={() => start()}>
              {t("until", { time: format.time(new Date(limit).toISOString()) })}
            </Button>
          )}
          {[25, 60]
            .filter((minutes) => now + minutes * MINUTE < limit)
            .map((minutes) => (
              <Button
                key={minutes}
                variant={!next && minutes === 25 ? "default" : "outline"}
                onClick={() => start(minutes)}
              >
                {t("minutes", { count: minutes })}
              </Button>
            ))}
        </div>
      )}
    </>
  );
}

type DayPage = "overview" | "tasks";

function QuietPanel({
  page,
  session,
  peek,
  toggle,
}: {
  page: DayPage;
  session: QuietSession;
  peek: boolean;
  toggle: () => void;
}) {
  const t = useT(quietMessages);
  const format = useFormatter();
  const [, setSession] = useQuietSession();
  const { next, limit, calendarNotice } = useQuietCalendar(session.startedAt);
  useEffect(() => {
    if (limit >= session.until) return;
    setSession((current) => {
      if (!current || limit >= current.until) return current;
      return limit <= Date.now() ? null : { ...current, until: limit, shortened: true };
    });
  }, [limit, session.until, setSession]);

  return (
    <Card>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div aria-live="polite">
            <h2 className="font-semibold text-xl">
              {t("active", { time: format.time(new Date(session.until).toISOString()) })}
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              {t(limit === session.until ? (session.shortened ? "shortened" : "prep") : "clearing")}
            </p>
          </div>
          <Lake className="w-40 max-w-full shrink-0 text-foreground/80 sm:w-52" />
        </div>
        <Intention
          compact
          value={session.intention}
          onChange={(intention) => setSession((current) => current && { ...current, intention })}
        />
        {calendarNotice}
        {next && (!peek || page === "tasks") && (
          <div className="border-t pt-4">
            <NextMeeting key={next.id} meeting={next} />
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <span className="text-sm text-muted-foreground">{t(peek ? "full" : "tasks")}</span>
          <Button variant="ghost" size="sm" onClick={toggle}>
            {t(peek ? "hide" : "peek")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** Both pages share one end time and intention. Peeking only changes the current page. */
export function QuietPage({
  page,
  title,
  description,
  actions,
  children,
}: {
  page: DayPage;
  title: string;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const t = useT(quietMessages);
  const timeZone = useTimeZone();
  const [session, setSession] = useQuietSession();
  const [peek, setPeek] = useState(false);
  const quietDay = session && !peek ? dayInZone(timeZone) : null;
  return (
    <Page className="max-w-4xl">
      <PageHeader
        title={title}
        description={description}
        actions={
          <>
            {!quietDay && actions}
            {session ? (
              <Button size="sm" variant="outline" onClick={() => setSession(null)}>
                {t("end")}
              </Button>
            ) : (
              <Dialog>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline">
                    <TreePine aria-hidden />
                    {t("title")}
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <QuietOptions
                    onStart={(value) => {
                      setPeek(false);
                      setSession(value);
                    }}
                  />
                </DialogContent>
              </Dialog>
            )}
          </>
        }
      />
      {session && <QuietPanel page={page} session={session} peek={peek} toggle={() => setPeek(!peek)} />}
      <QuietDayContext.Provider value={quietDay}>{children}</QuietDayContext.Provider>
    </Page>
  );
}
