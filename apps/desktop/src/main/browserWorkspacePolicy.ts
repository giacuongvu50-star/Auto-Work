import { createHash } from 'node:crypto';
import type { WorkspaceBounds } from '../shared/browserWorkspace';

export function browserWorkspaceUrl(raw: string): string {
  if (typeof raw !== 'string' || raw.length > 4000 || !raw.trim()) throw Error('请输入网站地址');
  const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('请使用 HTTPS 网站地址');
  return url.href;
}
/** Only user-entered address-bar text may become a search. Page navigation stays URL-only. */
export function browserWorkspaceAddress(raw: string): string {
  if (typeof raw !== 'string' || raw.length > 4000 || !raw.trim()) throw Error('请输入搜索词或网站地址');
  const text = raw.trim();
  if (/^[a-z][a-z\d+.-]*:/i.test(text)) return browserWorkspaceUrl(text);
  // Domain names (including international domains), with an optional path/query/fragment.
  const host = text.split(/[/?#]/, 1)[0];
  if (!/\s/.test(host) && host.includes('.') && !host.includes('@')) {
    try { return browserWorkspaceUrl(text); } catch { /* ordinary keywords may contain dots */ }
  }
  return `https://www.baidu.com/s?wd=${encodeURIComponent(text)}`;
}
export function browserWorkspacePartition(profileId: string, accountId: string | null): string {
  return 'persist:gravity-browser-' + createHash('sha256').update(JSON.stringify([profileId, accountId])).digest('hex').slice(0, 32);
}
export function browserWorkspaceBounds(raw: WorkspaceBounds, width: number, height: number): WorkspaceBounds {
  if (!raw || ![raw.x, raw.y, raw.width, raw.height].every(Number.isFinite)) throw Error('浏览器布局无效');
  const x = Math.max(0, Math.min(width, Math.round(raw.x))), y = Math.max(0, Math.min(height, Math.round(raw.y)));
  return { x, y, width: Math.max(0, Math.min(width - x, Math.round(raw.width))), height: Math.max(0, Math.min(height - y, Math.round(raw.height))) };
}
