import { coverConcept, visualOnlyConcept, requiresImageReference, assertDrawableImageConcept, miniProgramCostScene, upgradeLegacyCostConcept, type ImageCardCopy, type ImagePurpose } from '@gravity/core';

/** Text layout data must never replace a user's confirmed scene or object counts. */
export function imageArtworkPrompt(prompt: string, card?: ImageCardCopy, purpose?: ImagePurpose, hasReference = false): string {
  const evidence = card ? [card.takeaway, ...card.points].join('；') : '';
  const upgraded = card ? upgradeLegacyCostConcept(prompt, card.heading, evidence) : prompt;
  const selected = purpose === 'cover' ? coverConcept(upgraded) : upgraded;
  const simulated = !hasReference && requiresImageReference(selected);
  const drawable = simulated ? illustrativeConcept(selected) : selected;
  const visual = visualOnlyConcept(drawable, hasReference);
  if (visual && visual !== '中文内容卡片') assertDrawableImageConcept(visual);
  if (!card) {
    if (!visual.trim()) throw new Error('这份构思只有文字或截图清单，没有可绘制的单张画面。请自动生成描述，或选择中文配图单独排版文字；截图请从素材库提供。');
    return visual;
  }
  if (purpose === 'cover') return `${visual && visual !== '中文内容卡片' ? visual : /小程序/.test(card.heading) && /费用|价格|多少钱|成本|预算/.test(card.heading) ? miniProgramCostScene(evidence) : missingScene()}\n按以上已有构思制作封面画面，主题清晰；仅在需要标题排版时预留安全区域，保留已指定的主体比例与构图。不绘制文字、数字、Logo，文字由后续排版添加。`;
  const confirmed = visual && visual !== '中文内容卡片' ? `${visual}\n以上已确认画面的主体、构图、风格和准确数量优先；下方文字资料不能改变这些要求。\n` : '';
  const defaultScene = !confirmed && /小程序/.test(card.heading) && /费用|价格|多少钱|成本|预算/.test(card.heading) ? miniProgramCostScene(evidence) : '';
  if (!confirmed && !defaultScene) missingScene();
  // The confirmed visual brief already describes the source relationship.
  // Reinjecting heading/takeaway/points invites the raster model to draw labels.
  return `${confirmed || defaultScene}保留已有构思的画风、光线层次、主体比例与留白；根据当前用途保持重点清楚。不画文字、数字、Logo、幻灯片或文字卡片；标题和观点只由后续中文排版添加。`;
}

function missingScene(): never {
  throw new Error('文字标题和观点已有，但缺少可绘制的具体画面。请编辑画面构思，说明主体、动作和关系；真实截图请提供素材。');
}

/** Simulate only unavailable document/UI assets; preserve the surrounding scene. */
export function illustrativeConcept(concept: string): string {
  const scene = concept
    .replace(/\[(?:素材|参考图|参考素材)[:：][^\]]*\]/g, '')
    .replace(/[^\s，。；、:：]*\.(?:png|jpe?g|webp)\b/gi, '')
    .replace(/真实项目(?:过程)?产物/g, '项目流程概念')
    .replace(/(?:真实|本项目|本人的项目)(?=.{0,6}(?:界面|页面|文档|后台|截图))/g, '示意')
    .replace(/((?:界面|页面|后台|终端|软件|项目|聊天|数据|打字)[^，。；\n]{0,8}|参考|原始|已有|真实)截图/g, '$1示意画面')
    .replace(/上线后的后台页面/g, '模拟后台面板')
    .replace(/需求清单表|接口文档|交付说明文档/g, '空白流程卡片')
    .replace(/客户名和敏感信息打码/g, '不包含个人信息')
    .trim();
  if (!scene || !/[\p{L}\p{N}]/u.test(scene.replace(/界面示意画面|截图|首图|封面/g, ''))) {
    throw new Error('请补充要表达的主题或画面内容；只有文件名无法确定生成什么。');
  }
  return `${scene}。仅涉及未提供素材的软件页面、终端或文档时绘制模拟面板，用无字色块和线条表达结构；这些面板不代表真实项目记录，不包含可读代码、账号或业务数据。其他主体、数量、动作、构图与摄影或插画风格沿用原意，不把整张画面改成示意插画。`;
}
