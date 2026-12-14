import { useEffect, useId, useState } from "react";
import { Check, ChevronDown, TreePine } from "lucide-react";
import { useShortcutsPreference } from "@meldgrove/ui/app-frame";
import { Button } from "@meldgrove/ui/button";
import { ButtonGroup } from "@meldgrove/ui/button-group";
import { Input } from "@meldgrove/ui/input";
import { Kbd } from "@meldgrove/ui/kbd";
import { Label } from "@meldgrove/ui/label";
import { Popover, PopoverTrigger, PopoverContent } from "@meldgrove/ui/popover";
import { useNowAt } from "@/hooks/use-now-at";
import { useCalmSession, type CalmSession } from "@/app/calm-mode";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { MINUTE, useCalmCalendar } from "./calm-calendar";
import { calmMessages } from "./calm-messages";

function toggle(current: CalmSession | null): CalmSession | null {
  return current ? null : { timer: null, intention: "" };
}

export function CalmButton({ compact = false }: { compact?: boolean }) {
  const [session, setSession] = useCalmSession();
  const [shortcuts] = useShortcutsPreference();
  const t = useT(calmMessages);
  const format = useFormatter();
  const label = session ? t("end") : t("title");
  const until = session?.timer?.until;
  const text = until ? t("active", { time: format.time(new Date(until).toISOString()) }) : label;

  useEffect(() => {
    if (!shortcuts) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "c" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest('input,textarea,select,[contenteditable],[role="textbox"],[role="combobox"]')
      )
        return;
      // The frame owns the second letter after G. Open layers own their keys.
      if (
        document.querySelector(
          '[data-slot="go-hint"],[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"],[role="menu"][data-state="open"],[role="listbox"][data-state="open"]',
        )
      )
        return;
      event.preventDefault();
      setSession(toggle);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [shortcuts, setSession]);

  return (
    <ButtonGroup aria-label={t("title")}>
      <Button
        size="sm"
        variant={session ? "secondary" : "outline"}
        aria-pressed={!!session}
        title={shortcuts ? label + " (C)" : label}
        aria-label={label}
        aria-keyshortcuts={shortcuts ? "c" : undefined}
        className="h-8 px-2"
        onClick={() => setSession(toggle)}
      >
        <TreePine aria-hidden className={session ? "fill-current" : undefined} />
        <span aria-live="polite" className={compact ? "sr-only" : "hidden sm:inline"}>
          {text}
        </span>
        {!compact && shortcuts && !session && <Kbd className="hidden md:inline-flex">C</Kbd>}
      </Button>
      {session && <CalmOptions session={session} />}
    </ButtonGroup>
  );
}

/** Keep watching a running timer when leaving the day pages. Manual sessions have no calendar limit. */
function CalmOptions({ session }: { session: CalmSession }) {
  const t = useT(calmMessages);
  const id = useId();
  const format = useFormatter();
  const [, setSession] = useCalmSession();
  const [open, setOpen] = useState(false);
  const { timer } = session;
  const { next, limit, calendarNotice } = useCalmCalendar(open || !!timer, timer?.startedAt);
  // A duration disappears as soon as it would run into the five-minute buffer.
  const now = useNowAt(open && next ? [limit, limit - 25 * MINUTE, limit - 60 * MINUTE] : []);
  useEffect(() => {
    if (!timer || limit >= timer.until) return;
    setSession((current) => {
      if (!current || current.timer !== timer) return current;
      return limit <= Date.now() ? null : { ...current, timer: { ...timer, until: limit } };
    });
  }, [timer, limit, setSession]);

  function choose(minutes?: number) {
    const startedAt = Date.now();
    const until = minutes ? Math.min(startedAt + minutes * MINUTE, limit) : limit;
    if (minutes !== 0 && (!Number.isFinite(until) || until <= startedAt)) {
      return;
    }
    setSession((current) => current && { ...current, timer: minutes === 0 ? null : { startedAt, until } });
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="secondary"
          className="h-8 w-8 px-0 border-l border-border"
          aria-label={t("options")}
          title={t("options")}
        >
          <ChevronDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 max-w-[calc(100vw-2rem)] space-y-4"
        aria-label={t("options")}
      >
        <div className="grid gap-2">
          <Label htmlFor={id}>{t("intention")}</Label>
          <Input
            id={id}
            aria-describedby={id + "-privacy"}
            placeholder={t("placeholder")}
            autoComplete="off"
            maxLength={160}
            value={session.intention}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) setOpen(false);
            }}
            onChange={(event) => {
              const intention = event.target.value;
              setSession((current) => current && { ...current, intention });
            }}
          />
          <p id={id + "-privacy"} className="text-muted-foreground text-xs">
            {t("privacy")}
          </p>
        </div>
        <div className="grid gap-1 border-t pt-3">
          <p className="text-sm font-medium">
            {timer ? t("active", { time: format.time(new Date(timer.until).toISOString()) }) : t("end")}
          </p>
          <Button size="sm" variant="ghost" className="justify-between" onClick={() => choose(0)}>
            {t("manual")}
            {!timer && <Check />}
          </Button>
          {[25, 60]
            .filter((minutes) => now + minutes * MINUTE < limit)
            .map((minutes) => (
              <Button
                size="sm"
                variant="ghost"
                className="justify-start"
                key={minutes}
                onClick={() => choose(minutes)}
              >
                {t("minutes", { count: minutes })}
              </Button>
            ))}
          {next && limit > now && (
            <Button size="sm" variant="ghost" className="justify-start" onClick={() => choose()}>
              {t("until", { time: format.time(new Date(limit).toISOString()) })}
            </Button>
          )}
          {calendarNotice}
          {next && (
            <p className="text-xs text-muted-foreground">
              {limit <= now ? t("soon") : t("buffer", { time: format.time(next.start) })}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
