import type { ImageQuality } from '@gravity/core';

/** Planning depth is independent of provider routing and does not add image calls. */
export function imagePromptQuality(quality: ImageQuality = 'standard') {
 const shared='各档都必须对应当前画面想法；有正文时对应本页事实和一个清楚要点；质量更高不代表增加物体、人物、步骤或虚构信息。准确中文、代码和标签另放 card，由程序排版。已有明确主体、数量、画风和参考约束保持不变。';
 if(quality==='quick')return {
  label:'快速',length:'100–180',tokensPerPage:1000,
  rules:`快速档：用精简、可执行的画面描述探索方向。写明本页要点对应的主体、一个动作或关系、主要位置、画幅、基本画风与光线；简化次要材质和背景，保留内容含义。${shared}`,
 };
 return {
  label:'标准',length:'260–420',tokensPerPage:1600,
  rules:`标准档：按所选图片专项细化，不只在快速描述后追加“精致、高清”等词。依次明确：①正文要点如何通过可见动作或对象关系表达；②主体及辅助对象的位置、比例、朝向与交互关系；③主视觉焦点、前中后景和视线顺序，缩略图仍能辨认关键动作；④适合当前画风的轮廓、材质、边缘、表面及必要环境细节；⑤光源方向、软硬、明暗层级、主辅配色；需要表现尺度时用正文相关的常见物件或明确相对比例作参照；⑥画幅与整组共同风格，需要文字排版时才预留安全区域。仅细化有信息作用的细节，不强加摄影参数到平面插画。数据与界面只能作明确概念示意，不编造真实告警、性能数值或产品截图。监控等信息场景应区分趋势、事件记录与通知的职责及相互关系，不让多个设备复制同一张装饰性曲线；此例只适用于正文确有这些要素的页面。生成前自行核对各要素是否支持同一要点、是否矛盾或遮挡，修正后只输出最终 JSON。${shared}`,
 };
}
