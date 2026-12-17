/**
 * 将标题、正文与话题标签整理为可直接粘贴发布到各平台的完整文案。
 */
export interface PublishCopyInput {
  title?: string | null;
  body?: string | null;
  hashtags?: string[] | null;
  utmLink?: string | null;
}

export function normalizeHashtags(hashtags?: string[] | null): string[] {
  if (!Array.isArray(hashtags)) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of hashtags) {
    if (typeof raw !== "string") continue;
    const cleaned = raw.trim().replace(/^#+/, "").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(`#${cleaned}`);
  }
  return normalized;
}

export function formatPublishCopy(input: PublishCopyInput): string {
  const sections: string[] = [];
  const title = (input.title ?? "").trim();
  const body = (input.body ?? "").trim();
  const utmLink = (input.utmLink ?? "").trim();
  const tags = normalizeHashtags(input.hashtags);

  if (title) sections.push(title);
  if (body) sections.push(body);
  if (utmLink && !body.includes(utmLink)) {
    sections.push(utmLink);
  }
  if (tags.length > 0) {
    sections.push(tags.join(" "));
  }
  return sections.join("\n\n");
}

/**
 * 跨平台复制文本到系统剪贴板（兼容 macOS / Windows 与受限剪贴板上下文）。
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 回退到 execCommand，兼容失焦窗口或受限环境
  }
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}
