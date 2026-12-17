import { xhsId } from '../../../../packages/core/src/collection/accounts/collection';

export type XhsCollectionAccess = { kind: 'login' | 'mismatch' | 'verification'; observedAccountId?: string };
export class XhsCollectionAccessError extends Error {
  constructor(public readonly access: XhsCollectionAccess) {
    super(access.kind === 'mismatch' ? '当前小红书账号与所选账号不一致，请切换账号后继续读取' : '请在小红书页面完成登录或验证，完成后自动继续读取');
  }
}

export function verifyXhsCollectionAccount(doc: Document, expected: string, identity: string | null) {
  // 自己的提示不参与平台登录状态识别。
  const body = doc.body.cloneNode(true) as HTMLElement;
  body.querySelector('[data-gravity-collection-login]')?.remove();
  const text = body.textContent ?? '';
  if (/安全验证|拖动滑块|验证码/.test(text)) throw new XhsCollectionAccessError({ kind: 'verification' });
  if (/\/(?:login|signin)(?:\/|$)/.test(new URL(doc.URL).pathname) || /扫码登录|请先登录/.test(text)) throw new XhsCollectionAccessError({ kind: 'login' });
  if (identity && identity !== expected) throw new XhsCollectionAccessError({ kind: 'mismatch', observedAccountId: identity });
  const links = [...doc.querySelectorAll<HTMLAnchorElement>('[data-testid="account-info"] a[href*="/user/profile/"],header a[href*="/user/profile/"],.user-info a[href*="/user/profile/"],.account-info a[href*="/user/profile/"]')];
  const ids = [...new Set(links.filter(el => {
    for (let n: Element | null = el; n; n = n.parentElement) {
      const style = doc.defaultView!.getComputedStyle(n);
      if (n.hasAttribute('hidden') || n.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  }).map(a => xhsId(a.href, 'account')).filter(Boolean))];
  if (ids.length > 1 || ids.length === 1 && ids[0] !== expected) throw new XhsCollectionAccessError({ kind: 'mismatch', ...(ids.length === 1 ? { observedAccountId: ids[0]! } : {}) });
  if (!identity && ids.length !== 1) throw new Error('笔记管理页尚未读取到当前创作者账号 ID；请刷新页面后重试');
}

export function collectionAccessFailure(error: unknown) {
  return { error: error instanceof Error ? error.message : '页面读取失败', ...(error instanceof XhsCollectionAccessError ? { access: error.access } : {}) };
}
