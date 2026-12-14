import { useState } from "react";
import { Frame, Undo2 } from "lucide-react";
import { Button } from "@meldgrove/ui/button";
import { Card, CardContent } from "@meldgrove/ui/card";
import { Bench, Lake } from "@/components/lake";
import { defineMessages, useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import type { Clearing } from "./clearing";

const messages = defineMessages({
  en: {
    monday: "A Monday without meetings. This belongs in a museum.",
    frame: "Frame it",
    back: "Back to Monday",
    title: "Still life with calendar",
    medium: "{date} · Ink on empty space",
    before: "See before",
    after: "Back to now",
    wasBusy: "Previously booked",
    free: "Clear from {start} to {end}",
    one: "One hour in one piece.",
    two: "Two hours in one piece.",
    three: "Three hours in one piece.",
    hours: "{count} hours in one piece.",
    mixed: "{hours} h {minutes} min in one piece.",
  },
  de: {
    monday: "Ein Montag ohne Termine. Das gehört ins Museum.",
    frame: "Einrahmen",
    back: "Zurück zum Montag",
    title: "Stillleben mit Kalender",
    medium: "{date} · Tusche auf freier Fläche",
    before: "Vorher zeigen",
    after: "Zurück zu jetzt",
    wasBusy: "Vorher belegt",
    free: "Frei von {start} bis {end} Uhr",
    one: "Eine Stunde am Stück.",
    two: "Zwei Stunden am Stück.",
    three: "Drei Stunden am Stück.",
    hours: "{count} Stunden am Stück.",
    mixed: "{hours} Std. {minutes} Min. am Stück.",
  },
});

/** The print only receives the date. Nothing about the person or their calendar is drawn. */
export function MuseumPrint({ day }: { day: string }) {
  const t = useT(messages);
  const format = useFormatter();
  const [framed, setFramed] = useState(false);
  return (
    <Card>
      <CardContent className="grid gap-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Bench />
          <p className="min-w-0 flex-1 basis-56 text-lg font-medium text-balance">{t("monday")}</p>
          <Button size="sm" variant="outline" aria-expanded={framed} onClick={() => setFramed(!framed)}>
            {framed ? <Undo2 aria-hidden /> : <Frame aria-hidden />}
            {t(framed ? "back" : "frame")}
          </Button>
        </div>
        {framed ? (
          <figure className="mx-auto w-full max-w-lg border-[6px] border-neutral-800 bg-neutral-50 p-[6%] text-center text-neutral-900 shadow-md outline outline-1 outline-neutral-500">
            <Lake className="w-full" />
            <figcaption className="mt-4">
              <p className="font-serif text-xl italic sm:text-2xl">{t("title")}</p>
              <p className="mt-1 text-xs tracking-wide">{t("medium", { date: format.date(day) })}</p>
            </figcaption>
          </figure>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function ClearingCard({ gap }: { gap: Clearing }) {
  const t = useT(messages);
  const format = useFormatter();
  const [before, setBefore] = useState(false);
  const duration = gap.end - gap.start;
  const minutes = duration / 60_000;
  const hours = Math.floor(minutes / 60);
  const heading =
    minutes % 60
      ? t("mixed", { hours, minutes: minutes % 60 })
      : hours === 1
        ? t("one")
        : hours === 2
          ? t("two")
          : hours === 3
            ? t("three")
            : t("hours", { count: hours });
  const time = (ms: number) => format.time(new Date(ms).toISOString());
  return (
    <Card>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div aria-live="polite">
            <h3 className="text-lg font-medium">{heading}</h3>
            <p className="text-sm text-muted-foreground">
              {before
                ? t("wasBusy") +
                  " · " +
                  gap.before.map((span) => time(span.start) + "–" + time(span.end)).join(", ")
                : t("free", { start: time(gap.start), end: time(gap.end) })}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setBefore(!before)}>
            {t(before ? "after" : "before")}
          </Button>
        </div>
        <div aria-hidden className="flex items-center gap-3 text-xs tabular-nums text-muted-foreground">
          {time(gap.start)}
          <div className="relative h-6 flex-1 overflow-hidden rounded-md border border-foreground/25 bg-muted/40">
            {before ? (
              gap.before.map((span) => (
                <div
                  key={span.start}
                  className="absolute inset-y-0 bg-foreground/65"
                  style={{
                    left: ((span.start - gap.start) / duration) * 100 + "%",
                    width: ((span.end - span.start) / duration) * 100 + "%",
                  }}
                />
              ))
            ) : (
              <div className="absolute inset-2 flex items-center justify-center gap-2 text-foreground before:flex-1 before:border-t before:border-foreground/40 after:flex-1 after:border-t after:border-foreground/40">
                {hours} h {minutes % 60 ? (minutes % 60) + " min" : ""}
              </div>
            )}
          </div>
          {time(gap.end)}
        </div>
      </CardContent>
    </Card>
  );
}
