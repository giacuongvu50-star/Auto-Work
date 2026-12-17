export class PublishButtonNotReady extends Error {}

function parentOf(element: Element): Element | null {
  return element.parentElement ?? (element.getRootNode() as ShadowRoot).host ?? null;
}
function available(element: Element) {
  for (let current: Element | null = element; current; current = parentOf(current)) {
    if (current.matches('[hidden], [inert], [disabled], [aria-disabled="true"], [aria-busy="true"], [submit-disabled="true"], .disabled')) return false;
    const style = current.ownerDocument.defaultView!.getComputedStyle(current);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false;
  }
  return true;
}
function label(element: Element) {
  return (element.getAttribute('aria-label') ?? (element instanceof HTMLInputElement ? element.value : element.textContent) ?? '').replace(/\s+/g, '');
}
function rootOf(element: HTMLElement): ShadowRoot | null {
  if (element.shadowRoot) return element.shadowRoot;
  const api = (globalThis as typeof globalThis & { chrome?: { dom?: { openOrClosedShadowRoot?: (element: HTMLElement) => ShadowRoot | null } } }).chrome?.dom;
  try { return api?.openOrClosedShadowRoot?.(element) ?? null; } catch { return null; }
}
function targets(root: ParentNode, allowText: boolean): HTMLElement[] {
  const controls = [...root.querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"]')].filter(element => label(element) === '发布');
  if (controls.length || !allowText) return controls;
  const text = [...root.querySelectorAll<HTMLElement>('*')].filter(element => typeof element.click === 'function' && !element.matches('script,style,template') && label(element) === '发布');
  return text.filter(element => !text.some(child => child !== element && element.contains(child)));
}

export function findPublishButton(doc: Document): HTMLElement {
  const widgets = [...doc.querySelectorAll<HTMLElement>('xhs-publish-btn')];
  const candidates: HTMLElement[] = [];
  for (const widget of widgets) {
    if (widget.getAttribute('is-publish') === 'false' || !available(widget)) continue;
    candidates.push(...targets(rootOf(widget) ?? widget, true));
  }
  candidates.push(...targets(doc, false).filter(element => !element.closest('xhs-publish-btn')));
  const enabled = [...new Set(candidates)].filter(available);
  const unique = enabled.filter(element => !enabled.some(parent => parent !== element && parent.contains(element)));
  if (unique.length === 1) return unique[0];
  if (unique.length > 1) throw new PublishButtonNotReady(`发现 ${unique.length} 个可用发布按钮，无法确定目标，已停止`);
  throw new PublishButtonNotReady(`发布按钮尚未就绪（发布组件 ${widgets.length} 个，匹配内部或普通按钮 ${candidates.length} 个）；请检查平台提示或按钮禁用状态`);
}
