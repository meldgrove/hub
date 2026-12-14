import {
  createContext,
  useContext,
  useEffect,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";

export type QuietSession = { startedAt: number; until: number; intention: string; shortened?: boolean };
type QuietState = [QuietSession | null, Dispatch<SetStateAction<QuietSession | null>>];

const SessionContext = createContext<QuietState | null>(null);

/** Mounted once per signed-in person. Nothing is written to storage or sent to the server. */
export function QuietSessionProvider({ children }: { children: ReactNode }) {
  const state = useState<QuietSession | null>(null);
  const [session, setSession] = state;
  const until = session?.until;
  useEffect(() => {
    if (until === undefined) return;
    let timer: number;
    const check = () => {
      window.clearTimeout(timer);
      const remaining = until - Date.now();
      if (remaining > 0) timer = window.setTimeout(check, remaining);
      else setSession((current) => (current?.until === until ? null : current));
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", check);
    };
  }, [until, setSession]);

  return <SessionContext.Provider value={state}>{children}</SessionContext.Provider>;
}

export function useQuietSession() {
  const state = useContext(SessionContext);
  if (!state) throw new Error("Missing QuietSessionProvider");
  return state;
}

/** Only the two day pages provide a cutoff. Each module applies it to its own lists. */
export const QuietDayContext = createContext<string | null>(null);
export const useQuietDay = () => useContext(QuietDayContext);
