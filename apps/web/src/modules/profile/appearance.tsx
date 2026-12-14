import { Button } from "@meldgrove/ui/button";
import { AppearanceCard } from "@meldgrove/ui/settings-cards";
import { Lake } from "@/components/lake";
import { defineMessages, useT } from "@/i18n";
import { useTheme } from "@/lib/theme";

const messages = defineMessages({
  en: {
    light: "Pull the cord for daylight",
    dark: "Pull the cord for moonlight",
    toLight: "Switch to light mode",
    toDark: "Switch to dark mode",
  },
  de: {
    light: "Zieh an der Schnur für Tageslicht",
    dark: "Zieh an der Schnur für Mondlicht",
    toLight: "Zur hellen Darstellung wechseln",
    toDark: "Zur dunklen Darstellung wechseln",
  },
});

/** The whole picture is a single button, also usable by touch and keyboard. */
export function Appearance() {
  const { theme, resolved, setTheme } = useTheme();
  const t = useT(messages);
  const night = resolved === "dark";
  return (
    <div id="appearance" className="grid gap-3 sm:grid-cols-2">
      <AppearanceCard value={theme} onChange={setTheme} />
      <Button
        type="button"
        variant="outline"
        title={t(night ? "toLight" : "toDark")}
        className="group relative h-auto min-w-0 flex-col overflow-hidden rounded-xl border bg-card p-5 text-card-foreground whitespace-normal shadow-sm hover:bg-card hover:border-foreground/50 dark:bg-card dark:hover:bg-card"
        onClick={() => setTheme(night ? "light" : "dark")}
      >
        <Lake night={night} className="size-auto w-full max-w-80" />
        <span
          aria-hidden
          className="absolute -top-3 right-[18%] h-16 w-px bg-current group-active:translate-y-2"
        >
          <span className="absolute bottom-0 left-1/2 size-3 -translate-x-1/2 rounded-full border-2 border-current bg-card ring-2 ring-card group-hover:bg-current" />
        </span>
        <span className="text-sm">{t(night ? "light" : "dark")}</span>
      </Button>
    </div>
  );
}
