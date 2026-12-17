import type { ChatItem } from './ChatPanel';
import { parseContentHandoff } from '@gravity/core';

/** 仅本轮草稿参数错误可由后续真实成功结果恢复，其他执行失败继续保留。 */
export function withRecoveryStatus(items: ChatItem[], index: number): Extract<ChatItem, { kind: 'tool' }> {
  const item = items[index] as Extract<ChatItem, { kind: 'tool' }>;
  if (item.name !== 'prepare_content_handoff' || item.ok || item.running ||
      !/工具参数不是合法 JSON|工具参数格式有误|渠道与内容形式不匹配|内容形式与媒体类型不匹配/.test(item.label)) return item;
  for (let i = index + 1; i < items.length; i++) {
    const next = items[i];
    if (next.kind === 'user') break;
    if (next.kind === 'tool' && next.name === item.name && next.ok && !next.running && next.result && parseContentHandoff(next.result)) {
      return { ...item, recovered: true };
    }
  }
  return item;
}
