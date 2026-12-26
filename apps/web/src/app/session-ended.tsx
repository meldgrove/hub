import { useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { AnyRouter } from "@tanstack/react-router";
import { LogIn } from "lucide-react";
import type { Me } from "@hub/shared/api/users";
import { Button } from "@meldgrove/ui/button";
import { clearCalmMode } from "@/app/calm-mode";
import { discardUnsavedInput, hasUnsavedInput } from "@/app/unsaved-input";
import { meQuery } from "@/hooks/use-me";
import { defineMessages, useT } from "@/i18n";
import { apiUrl, setUnauthorizedHandler, stopRequests } from "@/lib/api";
import { startOver } from "@/lib/auth-client";

const messages = defineMessages({
  en: {
    title: "Your session ended",
    text: "Your unsaved text is still here. Sign in again in a new tab, then come back to this one.",
    signIn: "Sign in in a new tab",
    leave: "Leave without saving",
  },
  de: {
    title: "Deine Sitzung ist beendet",
    text: "Dein ungespeicherter Text ist noch da. Melde dich in einem neuen Tab wieder an und komm dann hierher zurück.",
    signIn: "In neuem Tab anmelden",
    leave: "Ohne Speichern verlassen",
  },
});

const CHECK_SECONDS = 5;

/** The covered page: whose session ended while text on it was not saved. */
type Covered = { personId: string | undefined };
let covered: Covered | null = null;

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** Nothing is sent from a covered page: a draft of its text would go to whoever signs in next. */
function setCovered(next: Covered | null) {
  covered = next;
  stopRequests(next !== null);
  listeners.forEach((listener) => listener());
}

/** Whether the page is covered because its session ended. */
export const useSessionEnded = () => useSyncExternalStore(subscribe, () => covered) !== null;

/**
 * What a 401 anywhere does: it means the session ended. A page with unsaved
 * text stays, covered (`SessionEndedCover`). Any other page makes way for the
 * sign-in page, without the data cached for the person whose session it was.
 */
export function watchSession(client: QueryClient, router: AnyRouter) {
  setCovered(null);
  setUnauthorizedHandler(() => {
    if (covered) return;
    if (hasUnsavedInput()) return setCovered({ personId: client.getQueryData<Me>(meQuery.queryKey)?.id });
    clearCalmMode();
    const { pathname, search, hash } = router.history.location;
    if (!pathname.startsWith("/sign-in")) {
      client.clear();
      void router.navigate({ to: "/sign-in", search: { redirect: pathname + search + hash } });
    }
  });
}

/** Who is signed in in this browser now. A plain request: those of the page are stopped. */
async function signedInPerson(): Promise<Me | null> {
  try {
    const response = await fetch(apiUrl("/me"), {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    });
    return response.ok ? ((await response.json()) as Me) : null;
  } catch {
    return null;
  }
}

/**
 * Covers the page until the same person is signed in again; their text is
 * still there then. When somebody else signs in, or the person gives the text
 * up, the page starts over.
 */
function Cover({ personId }: Covered) {
  const t = useT(messages);
  const id = useId();
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);

  // Requests stay stopped and the cover stays until the page is gone.
  const leave = () => {
    clearCalmMode();
    discardUnsavedInput();
    client.clear();
    startOver();
  };

  // A modal <dialog> makes everything else on the page inert, open dialogs included.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  // The page below must not react: its dialogs would close, with their text, on
  // Escape and on a click or the focus outside of them.
  useEffect(() => {
    const element = dialog.current!;
    const onKey = (event: KeyboardEvent) => {
      event.stopImmediatePropagation();
      if (event.key === "Escape") event.preventDefault();
    };
    const stop = (event: Event) => event.stopPropagation();
    window.addEventListener("keydown", onKey, { capture: true });
    element.addEventListener("pointerdown", stop);
    element.addEventListener("focusin", stop);
    return () => {
      window.removeEventListener("keydown", onKey, { capture: true });
      element.removeEventListener("pointerdown", stop);
      element.removeEventListener("focusin", stop);
    };
  }, []);

  const onSignedIn = useRef<(me: Me) => void>(() => undefined);
  useLayoutEffect(() => {
    onSignedIn.current = (me) => {
      if (me.id !== personId) return leave();
      setCovered(null);
      client.setQueryData(meQuery.queryKey, me);
      void client.refetchQueries({ type: "active", predicate: (query) => query.state.status === "error" });
    };
  });
  useEffect(() => {
    let checking = false;
    let done = false;
    const check = async () => {
      if (checking || done || document.visibilityState !== "visible") return;
      checking = true;
      const me = await signedInPerson();
      checking = false;
      if (!me || done) return;
      done = true;
      onSignedIn.current(me);
    };
    const onCheck = () => void check();
    const timer = window.setInterval(onCheck, CHECK_SECONDS * 1000);
    window.addEventListener("visibilitychange", onCheck);
    return () => {
      done = true;
      window.clearInterval(timer);
      window.removeEventListener("visibilitychange", onCheck);
    };
  }, []);

  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      // The browser can close it without Escape, e.g. with Android's Back.
      onClose={() => dialog.current?.showModal()}
      className="bg-background text-foreground pointer-events-auto fixed inset-0 m-0 grid h-dvh max-h-none w-full max-w-none place-items-center border-0 p-6"
    >
      <div className="grid max-w-md gap-4 text-center">
        <h2 id={`${id}-title`} className="text-lg font-semibold">
          {t("title")}
        </h2>
        <p id={`${id}-text`} className="text-muted-foreground text-sm">
          {t("text")}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild>
            <a href="/sign-in" target="_blank" rel="noopener">
              <LogIn />
              {t("signIn")}
            </a>
          </Button>
          <Button type="button" variant="outline" onClick={leave}>
            {t("leave")}
          </Button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

/** The cover of a page whose session ended, once for the whole app. */
export function SessionEndedCover() {
  const state = useSyncExternalStore(subscribe, () => covered);
  return state ? <Cover {...state} /> : null;
}
