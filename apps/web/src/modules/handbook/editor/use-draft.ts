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
  const [saved, setSaved] = useState<{ file: string; at: string } | null>(null);

  /** Stores the text unless it is stored (or being stored) already; false when that failed. */
  const store = useCallback((keepalive = false): Promise<boolean> => {
    const { pageId, file, baseRevision, savedFile, enabled } = latest.current;
    if (!enabled || file === savedFile) return Promise.resolve(true);
    const running = writing.current;
    // Closing the page sends it again: the browser may cancel the request on its way.
    if (file === stored.current && !(keepalive && running)) return running ?? Promise.resolve(true);
    stored.current = file;
    const send = () =>
      rawRequest("PUT", `/pages/${pageId}/draft`, { body: { markdown: file, baseRevision }, keepalive });
    // One write after the other, so an older text never lands last. Closing the page can't wait.
    const write: Promise<boolean> = (running && !keepalive ? running.then(send) : send())
      .then(
        (response) => {
          if (!response.ok) {
            if (stored.current === file) stored.current = null;
            return false;
          }
          setSaved({ file, at: new Date().toISOString() });
          return true;
        },
        () => {
          if (stored.current === file) stored.current = null;
          return false;
        },
      )
      .finally(() => {
        if (writing.current === write) writing.current = null;
      });
    writing.current = write;
    return write;
  }, []);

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
  /** When the draft was last stored, while the text still differs from the page. */
  return {
    savedAt: saved && saved.file === input.file && input.file !== input.savedFile ? saved.at : null,
    store,
  };
}

/** Removes the person's draft of a page (after saving or discarding). */
export function discardDraft(pageId: string) {
  return rawRequest("DELETE", `/pages/${pageId}/draft`).catch(() => undefined);
}
