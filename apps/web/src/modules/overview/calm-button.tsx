import { Suspense, useEffect } from "react";
import { TreePine } from "lucide-react";
import { useShortcutsPreference } from "@meldgrove/ui/app-frame";
import { Button } from "@meldgrove/ui/button";
import { ButtonGroup } from "@meldgrove/ui/button-group";
import { Kbd } from "@meldgrove/ui/kbd";
import { useCalmSession, type CalmSession } from "@/app/calm-mode";
import { useT } from "@/i18n";
import { useFormatter } from "@/lib/format";
import { lazyComponent } from "@/lib/lazy";
import { calmMessages } from "./calm-messages";

/** Only while calm mode is on: its menu reads the calendar. */
const CalmOptions = lazyComponent(() => import("./calm-options"), "CalmOptions");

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
      {session && (
        <Suspense fallback={null}>
          <CalmOptions session={session} />
        </Suspense>
      )}
    </ButtonGroup>
  );
}
