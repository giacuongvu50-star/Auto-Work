/** Select the cover from a series before applying counts or expanding its scene. */
export function coverConcept(concept: string): string {
  return concept.split(/(?:第\s*[2-9二三四五六七八九][\d一二三四五六七八九十]*(?:\s*[–—~-]\s*[\d一二三四五六七八九十]+)?\s*[张页幅]|末图|尾图|结尾图)[：:]?/u)[0].trim();
}

/** Layout copy and image filenames are not drawable content or attached assets. */
export function visualOnlyConcept(concept: string, hasReference = false): string {
  // Strip exact-copy directives before splitting clauses so their lists do not leak
  // into the raster brief as standalone labels. Preserve surrounding scene/actions.
  concept = concept.replace(/(?:卡面|纸面|屏幕上|画面上|便签上|表面)?\s*(?:只写词|只写|写上|写出文字|印上|题写|文字内容为|字幕(?:落在|为|写着))[:：]?[^，,。；;\n]*/gu, '');
  concept = concept.replace(/这是原方案第\s*\d+\s*\/\s*\d+\s*张[，,]只优化当前画面[，,]保留[^。\n]*?不改写为其他页[，,。]?/gu, '')
    .replace(/这是原方案第\s*\d+\s*\/\s*\d+\s*张[^。\n]*[。\n]/gu, '');
  // Purpose/help prose belongs to the editor, not the raster image payload.
  concept = concept.replace(/(?:制作图文笔记封面[:：](?:用一个清晰的主题主体|预留标题安全区域)|图文笔记封面，主题清晰)[^\n]*(?:\n|$)/g, '').replace(/制作图文笔记封面[:：]\s*/g, '');
  const layout = /(?:大字|小字|标题(?:为|是|写|内容)|写着|印有|标注|(?:文字|标题|标签|口号|题字)[^，。]*[「“"]|(?:\d+|[一二三四五六七八九十]+)条.*(?:项|清单)|清单图|清单表格|(?:需求|交付|接口|说明|合同|报告)[^，。；\n]{0,12}(?:文档|清单表|说明书)|(?:客户名|敏感信息).*打码)/iu;
  const unavailableAsset = /\.(?:png|jpe?g|webp)\b/iu;
  const isLayout = (clause: string) => layout.test(clause) || (!hasReference && (unavailableAsset.test(clause)||requiresImageReference(clause)));
  if (!isLayout(concept)) return concept.trim();
  return concept.split(/[。；\n]/u).flatMap(sentence => sentence.split(/[，,]/u))
    .filter(clause => !isLayout(clause))
    .map(clause => clause.replace(/^(?:首图|封面)[：:]\s*/u, '').trim()).filter(Boolean).join('，');
}

/** A screenshot request requires real pixels; file names and copy are not image assets. */
export function requiresImageReference(concept: string): boolean {
  return concept.split(/[。；\n，,]/).some(clause => {
    // Only concrete source assets require pixels. A photo/video-frame aesthetic does not.
    const references = /\.(?:png|jpe?g|webp)\b|(?:界面|页面|后台|终端|软件|项目|聊天|数据|打字)[^，。；\n]{0,8}截图|(?:参考|原始|已有|真实)截图|真实[^。]{0,12}(?:界面|页面|文档)|真实项目(?:过程)?产物|上线后的后台页面/gi;
    return [...clause.matchAll(references)].some(match => {
      // Only negation before this request counts. A later “不要水印” must not
      // exempt a genuine screenshot request; “改用” starts a new request.
      const prefix = clause.slice(0, match.index).split(/但是|但|而是|改用|改为/).at(-1) ?? '';
      return !/不(?:要|用|得|能|绘制|生成|冒充|出现|包含|含|展示|显示|使用)|禁止|避免|无需|没有|无$/.test(prefix);
    });
  });
}

export function assertDrawableImageConcept(concept: string): void {
  if (!concept.trim() || concept.includes('中的实际对象与动作作为画面主体，呈现一个具体场景') || /^(?:中文内容卡片|(?:编辑插画[。]?)?以[“「].*[”」]中的实际对象与动作作为画面主体，呈现一个具体场景[。]?)$/.test(concept.trim())) {
    throw new Error('没有明确的可绘制主体与动作。请填写具体画面构思；需要项目截图时，请提供真实参考图，不能仅用任务标题或文案代替。');
  }
}
