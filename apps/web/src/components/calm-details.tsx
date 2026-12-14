import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@meldgrove/ui/button";
import { useCalmMode } from "@/app/calm-mode";
import { defineMessages, useT } from "@/i18n";

const messages = defineMessages({
  en: { show: "Show details", hide: "Hide details", all: "Show everything", less: "Show less" },
  de: {
    show: "Details anzeigen",
    hide: "Details ausblenden",
    all: "Alles anzeigen",
    less: "Weniger anzeigen",
  },
});

/** Revealing details applies only to this page and this visit to Calm mode. */
export function useCalmDetails(dayPage = false) {
  const t = useT(messages);
  const active = useCalmMode();
  const [expanded, setExpanded] = useState(false);
  if (!active && expanded) setExpanded(false);
  const toggle = active ? (
    <Button
      variant="ghost"
      size="sm"
      className="text-muted-foreground w-fit"
      aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}
    >
      {expanded ? <ChevronUp /> : <ChevronDown />}
      {dayPage ? t(expanded ? "less" : "all") : t(expanded ? "hide" : "show")}
    </Button>
  ) : null;
  return { calm: active && !expanded, toggle };
}
