import type { ImageCardCopy } from './imageCard';

/** 保留整组上下文，但只生成指定页面的画面与排版文案。 */
export function currentImagePageConcept(index: number, count: number, pages: { title?: string; prompt: string; card?: ImageCardCopy }[]): string {
  return `这是整组第 ${index + 1}/${count} 张。只生成这一张的画面描述与卡片文案，不合并或改写其他页。沿用总览目录与当前页要点的名称、配色和对象含义，当前页的界面、动作与说明必须共同解释这一项，不改变其他页分工。结合正文与前后页避免重复；当前页已有内容作为本页依据，空白内容请补全。\n` +
    pages.map((page, i) => `第 ${i + 1} 张${i === index ? '（当前页）' : '（上下文）'}：${[page.title, page.prompt, page.card?.heading, page.card?.takeaway, ...(page.card?.points ?? [])].filter(Boolean).join('；')}`).join('\n');
}

/** Recover a legacy fallback that accidentally stored the planning envelope. */
export function imagePageVisualConcept(text: string, index: number): string {
  let value=text;
  for(let pass=0;pass<3;pass++) {
    if(!/^(?:这是整组第|这是原方案第|为这组图片的第)/.test(value.trim()))break;
    const lines=value.split('\n');
    const current=lines.find(line=>line.startsWith(`第 ${index+1} 张（当前页）：`))
      ?? lines.find(line=>line.startsWith(`第 ${index+1} 张：`));
    value=current ? current.replace(/^第 \d+ 张(?:（当前页）)?：/,'') : lines.slice(1).join('\n');
  }
  return value.trim();
}
