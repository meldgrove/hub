import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { z } from "zod";

const STORAGE_KEY = "hub.calm";
const savedMode = z.object({
  personId: z.string(),
  timer: z.object({ startedAt: z.int(), until: z.int() }).nullable(),
});

export type CalmSession = { timer: z.infer<typeof savedMode>["timer"]; intention: string };
type CalmState = [CalmSession | null, Dispatch<SetStateAction<CalmSession | null>>];
const SessionContext = createContext<CalmState | null>(null);

function restore(personId: string): CalmSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const saved = savedMode.parse(JSON.parse(raw));
    if (saved.personId !== personId) return null;
    const { timer } = saved;
    if (timer && (timer.until <= Date.now() || timer.until - Date.now() > 86_400_000)) return null;
    return { timer, intention: "" };
  } catch {
    return null;
  }
}

/** Only the switch and timer belong in storage. Never serialize the private line. */
export function clearCalmMode() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be blocked.
  }
}

/** Keyed by the signed-in person above the Hub, administration and full-screen editors. */
export function CalmSessionProvider({ personId, children }: { personId?: string; children: ReactNode }) {
  const state = useState<CalmSession | null>(() => (personId ? restore(personId) : null));
  const [session, setSession] = state;
  const timer = session?.timer;
  useLayoutEffect(() => {
    if (!personId) return;
    if (timer === undefined) return clearCalmMode();
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ personId, timer }));
    } catch {
      // The view still works until reload.
    }
  }, [personId, timer]);

  useEffect(() => {
    if (!timer) return;
    let timeout: number;
    const check = () => {
      window.clearTimeout(timeout);
      const remaining = timer.until - Date.now();
      if (remaining > 0) timeout = window.setTimeout(check, remaining);
      else setSession((current) => (current?.timer === timer ? null : current));
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", check);
    };
  }, [timer, setSession]);
  return <SessionContext.Provider value={state}>{children}</SessionContext.Provider>;
}

export function useCalmSession() {
  const state = useContext(SessionContext);
  if (!state) throw new Error("Missing CalmSessionProvider");
  return state;
}

export function useCalmMode() {
  return !!useContext(SessionContext)?.[0];
}

/** Only Overview and My tasks apply a due-date cutoff. */
export const CalmDayContext = createContext<string | null>(null);
export const useCalmDay = () => useContext(CalmDayContext);
