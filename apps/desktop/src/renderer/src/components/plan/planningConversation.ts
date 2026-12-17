import type { ChatItem } from '@/components/chat/ChatPanel';

/** 只带当前会话最近的原文供用户核对，不从自然语言猜测日期、渠道或次数。 */
export function planningConversationExcerpt(items: ChatItem[]): string {
  const messages = items.filter((item): item is Extract<ChatItem, {kind: 'user' | 'assistant'}> => item.kind === 'user' || item.kind === 'assistant');
  const start = messages.reduce((found, item, index) => item.kind === 'user' && item.content.startsWith('我想开始安排内容。') ? index : found, -1);
  const recent = messages.slice(Math.max(start, messages.length - 14, 0));
  const lines: string[] = [];
  let remaining = 8000;
  for (const item of [...recent].reverse()) {
    const line = `${item.kind === 'user' ? '我' : '合伙人'}：${item.content.trim()}`;
    if (line.length <= remaining) { lines.unshift(line); remaining -= line.length + 2; }
    else {
      if (remaining > 100) lines.unshift(`…${line.slice(-(remaining - 1))}`);
      break;
    }
  }
  return lines.join('\n\n');
}
