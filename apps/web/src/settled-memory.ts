import { useCallback, useSyncExternalStore } from "react";

/**
 * Occurrences the owner settled by hand, such as a Daily Briefing folded with Got it or a line under the masthead
 * dismissed, per occurrence key, in this browser only: not stored in the service and not replicated. Keys name
 * occurrences, never clock times. Each occurrence is forgotten after `forgetAfterMs`, so the store stays small.
 */
export interface SettledMemory {
  /** Remember one occurrence as settled, dropping ones older than `forgetAfterMs`. */
  settle: (key: string, now?: number) => void;
  /** Forget that one occurrence was settled. */
  unsettle: (key: string) => void;
  /** The settled occurrence keys, and ways to settle one and to open it again. */
  useSettled: () => { settled: ReadonlySet<string>; settle: (key: string) => void; unsettle: (key: string) => void };
}

type Store = Record<string, number>;

function parse(raw: string | null): Store {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((e): e is [string, number] => typeof e[1] === "number"));
  } catch {
    // A value another version wrote or a hand edit: start again rather than fail the page.
    return {};
  }
}

/** One settled-occurrence store in `localStorage` under `storageKey`. */
export function createSettledMemory(storageKey: string, forgetAfterMs: number): SettledMemory {
  const listeners = new Set<() => void>();
  let cache: { raw: string | null; keys: ReadonlySet<string> } = { raw: null, keys: new Set() };

  function readRaw(): string | null {
    try {
      return localStorage.getItem(storageKey);
    } catch {
      // Storage blocked (private window, site data off): nothing is remembered, and every occurrence shows until it leaves.
      return null;
    }
  }

  function snapshot(): ReadonlySet<string> {
    const raw = readRaw();
    if (raw !== cache.raw) cache = { raw, keys: new Set(Object.keys(parse(raw))) };
    return cache.keys;
  }

  function notify() {
    for (const l of listeners) l();
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    // What another tab settles counts here too.
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey) listener();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  }

  /** Write `next`; when storage refuses, `fallback` keeps the change for this page. */
  function write(next: Store, fallback: ReadonlySet<string>) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Storage blocked or full: the change still applies for this page, through the cache.
      cache = { raw: cache.raw, keys: fallback };
    }
    notify();
  }

  function settle(key: string, now = Date.now()): void {
    const kept = Object.fromEntries(Object.entries(parse(readRaw())).filter(([, at]) => now - at < forgetAfterMs));
    write({ ...kept, [key]: now }, new Set([...cache.keys, key]));
  }

  function unsettle(key: string): void {
    const kept = Object.fromEntries(Object.entries(parse(readRaw())).filter(([k]) => k !== key));
    write(kept, new Set([...cache.keys].filter((k) => k !== key)));
  }

  function useSettled() {
    const settled = useSyncExternalStore(subscribe, snapshot);
    const settleKey = useCallback((key: string) => settle(key), []);
    const unsettleKey = useCallback((key: string) => unsettle(key), []);
    return { settled, settle: settleKey, unsettle: unsettleKey };
  }

  return { settle, unsettle, useSettled };
}
