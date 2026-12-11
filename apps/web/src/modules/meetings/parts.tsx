import { useState } from "react";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import type { OpenMeeting } from "@hub/shared/api/meetings";
import type { SourceState } from "@hub/shared/api/overview";
import { Badge } from "@/ui/components/badge";
import { Button } from "@/ui/components/button";
import { Spinner } from "@/ui/components/spinner";
import { EmptyState } from "@/ui/components/states";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { useFormatter } from "@/lib/format";
import { useMeetingAction, useOpenLog } from "./api";
import { messages } from "./messages";

/** "Monday 7 December, 09:00–10:00" */
export function useWhen() {
  const t = useT(messages);
  const format = useFormatter();
  return (start: string, end: string) =>
    t("when", { day: format.day(start), start: format.time(start), end: format.time(end) });
}

/** A meeting of the person's calendar that waits for its log: Log, or Don't log. */
export function OpenMeetingRow({ meeting }: { meeting: OpenMeeting }) {
  const t = useT(messages);
  const when = useWhen();
  const act = useMeetingAction();
  const openLog = useOpenLog();
  const [pending, setPending] = useState<"log" | "skip" | null>(null);
  const run = async (what: "log" | "skip") => {
    setPending(what);
    try {
      if (what === "log") await openLog(meeting);
      else {
        await act("post", "/skips", { eventId: meeting.eventId });
        toast.success(t("dontLogDone"));
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(null);
    }
  };
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <p className="font-medium break-words">{meeting.title ?? t("untitled")}</p>
        <p className="text-muted-foreground text-sm">
          {when(meeting.start, meeting.end)} · {t("others", { count: meeting.others })}
        </p>
      </div>
      {meeting.draft ? (
        <Badge variant="secondary">
          <Sparkles aria-hidden />
          {t("draftReady")}
        </Badge>
      ) : null}
      <div className="flex gap-2">
        <Button variant="ghost" size="sm" disabled={pending !== null} onClick={() => void run("skip")}>
          {pending === "skip" ? <Spinner /> : null}
          {t("dontLog")}
        </Button>
        <Button size="sm" disabled={pending !== null} onClick={() => void run("log")}>
          {pending === "log" ? <Spinner /> : null}
          {meeting.logId ? t("openLog") : t("log")}
        </Button>
      </div>
    </li>
  );
}

/** Why the calendar shows nothing. */
export function CalendarNotice({ state }: { state: Exclude<SourceState, "ok"> }) {
  const t = useT(messages);
  return (
    <EmptyState
      title={t("calendarUnavailable")}
      description={state === "unavailable" ? undefined : t("calendarUnavailableHint")}
    />
  );
}
