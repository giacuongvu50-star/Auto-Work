import { getSetting, setSetting } from "../../storage";

export interface LocalMonthlyUsage {
  month: string;
  byokImages: number;
  localImages: number;
  videos: number;
  byokTextCalls: number;
}

function counts(raw: string | null): Record<string, number> {
  try {
    const value: unknown = JSON.parse(raw ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, n]) =>
      typeof n === "number" && Number.isSafeInteger(n) && n >= 0));
  } catch { return {}; }
}

function dateKey(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** 旧媒体计数不含账号归属，只能作为本机统计展示。 */
export function getLocalMonthlyUsage(now = new Date()): LocalMonthlyUsage {
  const month = dateKey(now).slice(0, 7);
  const result: LocalMonthlyUsage = { month, byokImages: 0, localImages: 0, videos: 0, byokTextCalls: 0 };
  for (let day = 1; day <= now.getDate(); day++) {
    const date = `${month}-${String(day).padStart(2, "0")}`;
    for (const [model, count] of Object.entries(counts(getSetting(`image_usage_${date}`)))) {
      if (model === "codex-local") result.localImages += count;
      else result.byokImages += count;
    }
    result.videos += Object.values(counts(getSetting(`video_usage_${date}`))).reduce((a, b) => a + b, 0);
    result.byokTextCalls += counts(getSetting(`byok_text_usage_${date}`)).calls ?? 0;
  }
  return result;
}

/** 统计失败不影响已成功的模型调用，也不记录调用内容。 */
export function recordByokTextUsage(now = new Date()): void {
  try {
    const key = `byok_text_usage_${dateKey(now)}`;
    const calls = counts(getSetting(key)).calls ?? 0;
    setSetting(key, JSON.stringify({ calls: calls + 1 }));
  } catch { console.warn("[gravity] 本机文字用量记录失败"); }
}
