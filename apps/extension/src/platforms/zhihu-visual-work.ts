import { zhihuId, type CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';

/** Identity only. Never read a card's metric text or its ancestors. */
export function zhihuVisualWorkIdentity(doc: Document, href: string, task: CollectionTask, loggedId: string | null) {
  const url = new URL(href);
  if (task.platform !== 'zhihu' || url.origin !== 'https://www.zhihu.com' || url.pathname !== '/creator/manage/creation/all') throw Error('页面已离开知乎作品管理页');
  if (!loggedId) throw Error('尚未确认知乎登录账号');
  if (loggedId !== task.expectedAccountId) throw Error('知乎登录账号与目标账号不一致');
  const idOf = (href: string) => zhihuId(href, 'article') ?? zhihuId(href, 'answer') ?? zhihuId(href, 'pin');
  const rawLinks = [...doc.querySelectorAll<HTMLAnchorElement>('a[href]')].map(a => ({ id: idOf(a.href), title: (a.textContent ?? '').replace(/\s+/g, ' ').trim() })).filter(a => a.id && a.title);
  // The title link includes the content kind and publish date; the excerpt is
  // a second link to the same ID. Strip only that identity header, not card data.
  const headers = rawLinks.flatMap(a => {
    const match = a.title.match(/^(?:文章|回答|想法)\s*(.+?)\s*发布于\s*.+$/);
    return match ? [{ id: a.id, title: match[1]!.trim() }] : [];
  });
  const links = headers.length ? headers : rawLinks;
  const titles = [...new Set(links.filter(a => a.id === task.noteId).map(a => a.title))];
  if (titles.length !== 1 || titles[0]!.length > 200) throw Error('尚未找到目标作品的唯一标题链接，请在管理页显示这篇作品');
  const title = titles[0]!;
  if (links.some(a => a.id !== task.noteId && a.title === title)) throw Error('有同名作品，无法可靠区分截图卡片');
  return { loggedId, noteId: task.noteId, title };
}
