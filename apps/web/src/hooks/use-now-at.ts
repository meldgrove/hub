import { useEffect, useState } from "react";

/** Recheck the clock at the next deadline, even when the data hasn't changed. */
export function useNowAt(deadlines: number[]) {
  const [tick, setTick] = useState(0);
  const now = Date.now();
  const next = Math.min(...deadlines.filter((at) => at > now));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const update = () => setTick((value) => value + 1);
    // A multi-day event can outlast the browser's maximum timeout.
    const timer = window.setTimeout(update, Math.min(next - Date.now(), 2_147_483_647));
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [next, tick]);
  return now;
}
