import { useCallback, useSyncExternalStore } from "react";

const PREFIX = "gravity:workshop:";
const CHANGE = "gravity:workshop-memory-changed";
const volatile = new Map<string, string>();
/** Persist only user navigation choices; loading an empty task list must not erase them. */
export function useWorkshopMemory(key: string, fallback = "", allowed?: readonly string[]) {
  const storageKey = PREFIX + key;
  const allowedKey = allowed?.join("\0");
  const read = useCallback(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved !== null && (!allowed || allowed.includes(saved)) ? saved : fallback;
    } catch { return volatile.get(storageKey) ?? fallback; }
  }, [storageKey, fallback, allowedKey]);
  const subscribe = useCallback((notify: () => void) => {
    const changed = (event: Event) => {
      if (event instanceof StorageEvent ? event.key === storageKey || event.key === null
        : (event as CustomEvent<string>).detail === storageKey) notify();
    };
    window.addEventListener("storage", changed);
    window.addEventListener(CHANGE, changed);
    return () => { window.removeEventListener("storage", changed); window.removeEventListener(CHANGE, changed); };
  }, [storageKey]);
  const value = useSyncExternalStore(subscribe, read, () => fallback);
  const remember = useCallback((next: string) => {
    try { localStorage.setItem(storageKey, next); } catch { volatile.set(storageKey, next); }
    window.dispatchEvent(new CustomEvent(CHANGE, { detail: storageKey }));
  }, [storageKey]);
  return [value, remember] as const;
}

export function readTaskVariant(taskId: string) {
  const key = PREFIX + 'task-variant:' + taskId;
  try { return localStorage.getItem(key); } catch { return volatile.get(key); }
}
