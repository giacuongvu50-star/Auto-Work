/** Always included in generation requests, including reference-based work. */
export const VIDEO_NO_WATERMARK_RULE = '完整视频所有帧均不得出现水印、平台角标、创作者署名、模型名称或生成来源标记，包括文字和图形标记。参考图片、参考视频及首尾帧中的此类标记不属于场景，生成时必须排除，不得复制、保留或重绘。';
export const VIDEO_NO_WATERMARK_RULE_EN = 'Every frame of the entire video must be free of watermarks, platform badges, creator signatures, model names and generation-source marks, whether text or graphics. Such marks in reference images, reference videos or first/last frames are not scene content: exclude them; never copy, preserve or redraw them.';
export function applyVideoWatermarkRule(prompt:string,english=false):string {
  const rule=english?VIDEO_NO_WATERMARK_RULE_EN:VIDEO_NO_WATERMARK_RULE;
  return prompt.includes(rule)?prompt:`${prompt}\n${rule}`;
}

/** Generated footage is a visual layer; accurate text belongs in recorded footage or editing. */
export const VIDEO_VISUAL_RULES =
  "只生成画面素材，字幕、标题、代码和数据留给后期叠加。屏幕、终端、文档和招牌如出现在画面中，" +
  "使用失焦的抽象色块与线条，保持不可读，不绘制任何汉字、字母、数字或伪文字；" +
  "画面无字幕、文字水印、乱码或镜像文字。" + VIDEO_NO_WATERMARK_RULE;

export function prepareVideoVisualPrompt(prompt: string): string {
  const trimmed = prompt.trim();
  return trimmed.includes(VIDEO_VISUAL_RULES) ? trimmed : `${trimmed}\n\n画面制作要求：${VIDEO_VISUAL_RULES}`;
}
