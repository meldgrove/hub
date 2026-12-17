import { useCallback, useEffect, useRef, useState } from "react";
import { DRAFT_SAVE_SECONDS } from "@hub/shared/handbook/limits";
import { rawRequest } from "./raw-api";

/**
 * Keeps the live editor's unsaved text on the server as the person's draft
 * of the page, every DRAFT_SAVE_SECONDS while it differs from what was
 * saved, and when the page closes (docs/architecture.md, "Edit locks and
 * drafts"). `store` writes it right away, e.g. before leaving the editor.
 */
export function useDraftAutosave(input: {
  pageId: string;
  file: string;
  baseRevision: number;
  /** The file as last saved to the page; no draft while they match. */
  savedFile: string;
  enabled: boolean;
}) {
  const latest = useRef(input);
  latest.current = input;
  /** The text stored, or on its way. */
  const stored = useRef<string | null>(null);
  /** The last write while it runs. */
  const writing = useRef<Promise<boolean> | null>(null);
  const paused = useRef(false);
  const [last, setLast] = useState<{ file: string; at: string } | { error: "size" | "failed" } | null>(null);

  /** Stores the text unless it is stored (or being stored) already; false when that failed. */
  const store = useCallback((keepalive = false): Promise<boolean> => {
    const { pageId, file, baseRevision, savedFile, enabled } = latest.current;
    if (!enabled || file === savedFile) return Promise.resolve(true);
    if (paused.current) return Promise.resolve(false);
    const running = writing.current;
    // Closing the page sends it again: the browser may cancel the request on its way.
    if (file === stored.current && !(keepalive && running)) return running ?? Promise.resolve(true);
    stored.current = file;
    const send = () =>
      rawRequest("PUT", `/pages/${pageId}/draft`, { body: { markdown: file, baseRevision }, keepalive });
    // One write after the other, so an older text never lands last. Closing the page can't wait.
    const request = (running && !keepalive ? running.then(send) : send()).catch(() => null);
    // A pagehide resend can overlap a write. Wait for both if the tab comes back.
    const write = (
      running && keepalive ? Promise.all([running, request]).then(([, result]) => result) : request
    ).then((response) => {
      if (writing.current === write) {
        writing.current = null;
        if (response?.ok) {
          setLast({ file, at: new Date().toISOString() });
        } else {
          stored.current = null;
          setLast({ error: response?.status === 413 ? "size" : "failed" });
        }
      }
      return response?.ok ?? false;
    });
    writing.current = write;
    return write;
  }, []);

  // A publish or discard removes the draft. Do not let an earlier PUT recreate it.
  const whilePaused = async (action: () => Promise<void>) => {
    if (paused.current) return false;
    paused.current = true;
    let timer: number | undefined;
    try {
      const running = writing.current;
      if (running) {
        const timeout = new Promise<false>((resolve) => {
          timer = window.setTimeout(() => resolve(false), 5000);
        });
        if (!(await Promise.race([running.then(() => true), timeout]))) return false;
      }
      await action();
      return true;
    } finally {
      window.clearTimeout(timer);
      paused.current = false;
    }
  };

  useEffect(() => {
    if (!input.enabled) return;
    const timer = window.setInterval(() => void store(), DRAFT_SAVE_SECONDS * 1000);
    // Closing the tab or the browser: keepalive lets the request finish (bodies up to 64 KiB).
    const closing = () => void store(true);
    window.addEventListener("pagehide", closing);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", closing);
    };
  }, [input.enabled, input.pageId, store]);
  // Keep the warning visible while typing, until a retry succeeds or there is nothing to save.
  const current = input.file !== input.savedFile ? last : null;
  return {
    savedAt: current && "at" in current && current.file === input.file ? current.at : null,
    error: current && "error" in current ? current.error : null,
    store,
    whilePaused,
  };
}
