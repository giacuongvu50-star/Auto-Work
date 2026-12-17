/** Narrow, deterministic checks; ambiguous creative decisions still belong to the planner. */
export function mouthOutsideFrame(value:string):boolean {
  return /下巴以下|下巴以[下外]|不露[出]?脸|不出现脸|不拍[摄]?脸|脸[部庞]?在画外|嘴[部巴]?在画外/.test(value);
}
export function visibilityConflict(value:string):boolean {
  const positive=value.split(/[，。；;\n]/).filter(s=>!/(?:不|无|无需|避免|禁止|取消|删除|去掉|不要)[^，。；;\n]*(?:口型|嘴|眼|脸)/.test(s)).join('；');
  return mouthOutsideFrame(value)&&/口型(?:自然|同步)|(?:清晰|可见|展示|露出|看到)(?:的)?(?:嘴|眼睛|眼神|脸部)|(?:嘴部|眼睛|脸部)(?:清晰可见|入镜)/.test(positive);
}
export const LEGACY_SCRIPT_REPAIR='旧稿中有未确认台词或画面冲突，请先重新整理分镜；原稿和已完成素材仍保留。';
