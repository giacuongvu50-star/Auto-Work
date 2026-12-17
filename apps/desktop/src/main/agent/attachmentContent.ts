import { readFileSync } from 'node:fs';
import type { ChatAttachment } from '@gravity/core';

const textExtensions = new Set(['txt','md','json','csv','log','ts','tsx','js','jsx','py','yaml','yml','xml','html','css']);
/** Chat has no visual analysis channel. Never decode media bytes as text or imply pixels were read. */
export function buildExpandedUserContent(text: string, attachments: ChatAttachment[]): string {
  if (!attachments.length) return text;
  const blocks = attachments.map(att => {
    const ext = att.ext.toLowerCase();
    const size = att.size < 1024 ? `${att.size} B` : att.size < 1024 * 1024 ? `${(att.size / 1024).toFixed(1)} KB` : `${(att.size / 1024 / 1024).toFixed(1)} MB`;
    if (/^(png|jpe?g|webp|gif|mp4|mov|webm|m4v)$/.test(ext)) {
      return `[参考附件 ${att.name} (${size})：仅收到文件，尚未分析画面、声音或风格。不要声称看过内容或推断画面；先询问用户最想借鉴什么，一次只问一个问题。]`;
    }
    if (textExtensions.has(ext) && att.size <= 100 * 1024) {
      try { return `[附件 ${att.name} (${size})]\n${readFileSync(att.filePath, 'utf-8')}`; } catch {}
    }
    return `[附件 ${att.name} (${size}) — 未提供文件内容]`;
  });
  return `${blocks.join('\n\n')}\n\n${text}`;
}
