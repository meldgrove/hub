import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { useBlocker, type ShouldBlockFn } from "@tanstack/react-router";
import { ConfirmDialog } from "@meldgrove/ui/confirm-dialog";
import { defineMessages, useT } from "@/i18n";

const messages = defineMessages({
  en: {
    leaveTitle: "Leave without saving?",
    leaveText: "Your changes are not saved anywhere.",
    leave: "Leave",
  },
  de: {
    leaveTitle: "Ohne Speichern verlassen?",
    leaveText: "Deine Änderungen werden nirgends gespeichert.",
    leave: "Verlassen",
  },
});

type Options = {
  /** What happens to the text when the person leaves; default: it is not saved anywhere. */
  consequence?: string;
  /** Runs once they chose to leave, e.g. keeps a draft. When it fails, they stay. */
  beforeLeave?: () => Promise<void>;
};

/** The forms on the page whose text is not saved. */
const forms = new Set<RefObject<Options>>();
/** Something else than a navigation that waits for the answer whether to leave, e.g. the sign-out. */
let waiting: (() => void) | null = null;

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether the page holds text that leaving it would lose. */
export const hasUnsavedInput = () => forms.size > 0;

/** Forgets the unsaved text: the page may go without a question, e.g. once its object is deleted. */
export function discardUnsavedInput() {
  forms.clear();
  changed();
}

/** Runs `leave`, which takes the page away, after asking when text on it is not saved. */
export function askToLeave(leave: () => void) {
  if (!hasUnsavedInput()) return leave();
  waiting = leave;
  changed();
}

/**
 * Asks before the page goes while a form's text is not saved (`dirty`): on
 * a link, the browser's Back, closing the tab and signing out
 * (`UnsavedInputGuard`). Call the returned function once the text is saved
 * and before navigating: React tells of the new `dirty` only later.
 */
export function useUnsavedInput(dirty: boolean, options: Options = {}): () => void {
  const form = useRef(options);
  useLayoutEffect(() => {
    form.current = options;
  });
  const release = useCallback(() => {
    if (forms.delete(form)) changed();
  }, []);
  useLayoutEffect(() => {
    if (!dirty) return;
    forms.add(form);
    changed();
    return release;
  }, [dirty, release]);
  return release;
}

/** Another page, or the same one for something else (`/logbook/new?type=…`). */
const shouldBlock: ShouldBlockFn = ({ current, next }) =>
  hasUnsavedInput() &&
  (current.pathname !== next.pathname || JSON.stringify(current.search) !== JSON.stringify(next.search));

/** The question whether to leave, once for the whole app. While on `hold` it waits, and nobody leaves. */
export function UnsavedInputGuard({ hold = false }: { hold?: boolean }) {
  const t = useT(messages);
  const unsaved = useSyncExternalStore(subscribe, hasUnsavedInput);
  const action = useSyncExternalStore(subscribe, () => waiting);
  const blocker = useBlocker({
    shouldBlockFn: shouldBlock,
    enableBeforeUnload: hasUnsavedInput,
    disabled: !unsaved,
    withResolver: true,
  });
  const asking = blocker.status === "blocked" || action !== null;
  const stay = () => {
    waiting = null;
    changed();
    blocker.reset?.();
  };
  // The text was saved while the question was open: the form goes on by itself.
  useEffect(() => {
    if (asking && !unsaved) stay();
  });
  return (
    <ConfirmDialog
      open={asking && unsaved && !hold}
      onOpenChange={(open) => {
        if (!open) stay();
      }}
      title={t("leaveTitle")}
      description={
        [...forms].map((form) => form.current.consequence).find((text) => text !== undefined) ??
        t("leaveText")
      }
      confirmLabel={t("leave")}
      destructive
      onConfirm={async () => {
        for (const form of forms) await form.current.beforeLeave?.();
        if (!action) return blocker.proceed?.();
        discardUnsavedInput();
        action();
      }}
    />
  );
}
