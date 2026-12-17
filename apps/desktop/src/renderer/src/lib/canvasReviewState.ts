const STORAGE_KEY = "gravity:approved-canvas-contents:v1";
export const REVIEW_CHANGED_EVENT = "gravity:review-changed";

function readSet(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

export function isCanvasContentApproved(contentId: string): boolean {
  return readSet().has(contentId);
}

export function markCanvasContentApproved(contentId: string): void {
  const next = readSet();
  next.add(contentId);
  try {
    // 只保留最近 200 条记录，避免 localStorage 无限增长
    const trimmed = Array.from(next).slice(-200);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {}
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(REVIEW_CHANGED_EVENT));
  }
}
