import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api.ts";
import { HeadsUpRecorder, type ClientInteraction, type RecordedEntry } from "./heads-up-recorder.ts";

/** How long entries opened in place wait to go out together. A draw sends at once: a decision made the moment an entry appears is recorded only against an occurrence the service already heard was shown. */
const SEND_AFTER_MS = 2000;
/** A row counts as on screen once this much of it shows. */
const ON_SCREEN_RATIO = 0.5;

/**
 * Send events to the interaction history, never waiting and never complaining: the history may miss an event, and the
 * owner never sees it fail. `keepalive` lets the request finish after the page hides or unloads.
 */
function send(events: readonly ClientInteraction[], keepalive: boolean): void {
  if (!events.length) return;
  api("/for-you-now/interactions", { method: "POST", body: { events }, keepalive }).catch(() => {
    // Recording is best effort: For you now works the same without it.
  });
}

/**
 * Record what For you now shows, for this Machine's interaction history, while `enabled` (Adaptive For you now on):
 * each occurrence shown once per page view, each entry's time on screen while the page was visible, and entries
 * opened in place. Returns the ref for the list's element and the call for an entry that opens.
 */
export function useHeadsUpRecording(enabled: boolean, entries: readonly RecordedEntry[]) {
  const [list, setList] = useState<HTMLElement | null>(null);
  const recorder = useRef<HeadsUpRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const byKey = useRef(new Map<string, string>());
  byKey.current = new Map(entries.map((e) => [e.itemKey, e.occurrenceId]));

  const flush = useCallback((keepalive: boolean) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (recorder.current) send(recorder.current.take(), keepalive);
  }, []);
  const later = useCallback(() => {
    timer.current ??= setTimeout(() => flush(false), SEND_AFTER_MS);
  }, [flush]);

  // One recorder per page view while enabled; switching off sends what was counted.
  useEffect(() => {
    if (!enabled) return;
    const r = new HeadsUpRecorder(() => Date.now(), document.visibilityState === "visible");
    recorder.current = r;
    const onVisibility = () => {
      r.page(document.visibilityState === "visible");
      if (document.visibilityState === "hidden") flush(true);
    };
    const onPageHide = () => {
      r.page(false);
      flush(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      r.draw([]);
      flush(true);
      recorder.current = null;
    };
  }, [enabled, flush]);

  useEffect(() => {
    if (!enabled || !recorder.current) return;
    recorder.current.draw(entries);
    flush(false);
  }, [enabled, entries, flush]);

  // Which rows are on screen; observed again whenever the rows change.
  useEffect(() => {
    const r = recorder.current;
    if (!enabled || !r || !list || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (seen) => {
        for (const s of seen) {
          const id = byKey.current.get((s.target as HTMLElement).dataset.itemKey ?? "");
          if (id) r.screen(id, s.intersectionRatio >= ON_SCREEN_RATIO);
        }
      },
      { threshold: [0, ON_SCREEN_RATIO, 1] },
    );
    for (const row of list.querySelectorAll<HTMLElement>("[data-item-key]")) observer.observe(row);
    return () => observer.disconnect();
  }, [enabled, list, entries]);

  const opened = useCallback(
    (entry: RecordedEntry) => {
      if (!enabled || !recorder.current) return;
      recorder.current.opened(entry);
      later();
    },
    [enabled, later],
  );
  return { listRef: setList, opened };
}
