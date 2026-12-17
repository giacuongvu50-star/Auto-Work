export type CanvasPresetCategory = 'style' | 'palette' | 'composition' | 'rhythm' | 'effect';

export interface CanvasPresetItem {
  id: string;
  category: CanvasPresetCategory;
  title: string;
  subtitle: string;
  badge: string;
  prompt: string;
  gradient: string;
  targetKind: 'image' | 'video';
}

export const PRESET_CATEGORY_META: Record<
  CanvasPresetCategory,
  { label: string; shortDesc: string; iconGradient: string }
> = {
  style: {
    label: '风格',
    shortDesc: '画面质感与美学基调',
    iconGradient: 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)',
  },
  palette: {
    label: '配色',
    shortDesc: '影调与情绪色彩体系',
    iconGradient: 'linear-gradient(135deg, #f97316 0%, #ec4899 55%, #06b6d4 100%)',
  },
  composition: {
    label: '构图',
    shortDesc: '主体机位与景别布局',
    iconGradient: 'linear-gradient(135deg, #8b5cf6 0%, #3b82f6 100%)',
  },
  rhythm: {
    label: '节奏',
    shortDesc: '运镜律动与剪切频率',
    iconGradient: 'linear-gradient(135deg, #f43f5e 0%, #f59e0b 100%)',
  },
  effect: {
    label: '特效',
    shortDesc: '光影氛围与电影细节',
    iconGradient: 'linear-gradient(135deg, #10b981 0%, #0ea5e9 100%)',
  },
};

export const CANVAS_PRESETS: CanvasPresetItem[] = [
  // 风格
  {
    id: 'style-cinematic',
    category: 'style',
    title: '写实电影感',
    subtitle: '35mm 胶片质感，自然肌理与电影级明暗对比',
    badge: '通用',
    prompt: '写实电影感，35mm 电影镜头，真实肌肤与材质细节，柔和戏剧光影，浅景深',
    gradient: 'linear-gradient(135deg, #1e293b 0%, #475569 50%, #f59e0b 100%)',
    targetKind: 'image',
  },
  {
    id: 'style-product-tvc',
    category: 'style',
    title: '高质感产品商业片',
    subtitle: 'A 线产品推广专用，棚拍级高光与干净质感',
    badge: 'A 线推广',
    prompt: '高端商业广告片质感，棚拍轮廓光，干净极简桌面陈设，精致反射与通透细节，8K 商业摄影',
    gradient: 'linear-gradient(135deg, #0f172a 0%, #312e81 55%, #818cf8 100%)',
    targetKind: 'image',
  },
  {
    id: 'style-xhs-editorial',
    category: 'style',
    title: '小红书高点击质感',
    subtitle: '清透自然生活光，强主体聚焦，适合封面与种草',
    badge: '种草封面',
    prompt: '小红书高质感生活摄影，通透自然窗光，清晰主体层次，真实可信的生活氛围，高级杂志构图',
    gradient: 'linear-gradient(135deg, #fb7185 0%, #f472b6 50%, #fbbf24 100%)',
    targetKind: 'image',
  },
  {
    id: 'style-cyber-tech',
    category: 'style',
    title: '未来科技感',
    subtitle: 'SaaS / AI 工具产品演示，玻璃质感与冷调光效',
    badge: '科技感',
    prompt: '现代未来科技美学，磨砂玻璃与冷色调霓虹边缘光，精密工业设计感，克制高级的科技氛围',
    gradient: 'linear-gradient(135deg, #020617 0%, #1d4ed8 55%, #22d3ee 100%)',
    targetKind: 'image',
  },
  {
    id: 'style-guochao',
    category: 'style',
    title: '国风新中式美学',
    subtitle: '温润雅致光影与东方留白，适合故事/文化起号',
    badge: 'B 线起号',
    prompt: '新中式东方电影美学，温润柔光，雅致材质与诗意留白，细腻服饰与器物纹理',
    gradient: 'linear-gradient(135deg, #7c2d12 0%, #b45309 50%, #0d9488 100%)',
    targetKind: 'image',
  },
  {
    id: 'style-anime-drama',
    category: 'style',
    title: '精致漫剧短剧风',
    subtitle: '高对比赛璐璐光影，人物情绪张力强',
    badge: '漫剧',
    prompt: '高端国漫剧场版质感，细腻线条与柔和赛璐璐阴影，人物眼神清澈有情绪张力，电影级分镜打光',
    gradient: 'linear-gradient(135deg, #4c1d95 0%, #db2777 55%, #f97316 100%)',
    targetKind: 'image',
  },

  // 配色
  {
    id: 'palette-warm-gold',
    category: 'palette',
    title: '暖调黄金时刻',
    subtitle: '日落金光与温润肤色，情绪治愈有代入感',
    badge: '治愈',
    prompt: '暖金色黄金时刻逆光色调，温暖琥珀高光与柔和暖棕阴影，氛围温馨治愈',
    gradient: 'linear-gradient(135deg, #f59e0b 0%, #ea580c 55%, #78350f 100%)',
    targetKind: 'image',
  },
  {
    id: 'palette-teal-orange',
    category: 'palette',
    title: '青橙电影级对比',
    subtitle: '经典好莱坞冷暖对冲，立体感强',
    badge: '电影感',
    prompt: '青橙电影级调色，环境冷青蓝暗部搭配人物暖橙高光，色彩层次分明',
    gradient: 'linear-gradient(135deg, #0e7490 0%, #1e293b 50%, #f97316 100%)',
    targetKind: 'image',
  },
  {
    id: 'palette-minimal-mono',
    category: 'palette',
    title: '极简高级灰白',
    subtitle: '理性克制的苹果风商业留白',
    badge: '高级感',
    prompt: '极简高级灰白配色，纯净柔和漫反射光线，低饱和中性影调，突出产品轮廓',
    gradient: 'linear-gradient(135deg, #f8fafc 0%, #94a3b8 55%, #334155 100%)',
    targetKind: 'image',
  },
  {
    id: 'palette-cream-ins',
    category: 'palette',
    title: '低饱和奶油风',
    subtitle: '柔和米白与莫兰迪绿，适合日常 vlog 与知识分享',
    badge: '日常',
    prompt: '低饱和奶油米白与浅鼠尾草绿配色，柔和明亮的自然日光，干净清爽',
    gradient: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 45%, #86efac 100%)',
    targetKind: 'image',
  },

  // 构图
  {
    id: 'comp-rule-of-thirds',
    category: 'composition',
    title: '三分法人物聚焦',
    subtitle: '人物位于视觉焦点，背景自然虚化',
    badge: '人像',
    prompt: '三分法黄金构图，人物主体居中偏右且目光自然，大光圈 f/1.8 奶油般背景虚化',
    gradient: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
    targetKind: 'image',
  },
  {
    id: 'comp-macro-hero',
    category: 'composition',
    title: '产品微距特写',
    subtitle: '突出核心材质、界面或细节卖点',
    badge: '卖点',
    prompt: '微距特写机位，低角度英雄视角聚焦核心产品细节，锐利主体与柔和前景虚化',
    gradient: 'linear-gradient(135deg, #0284c7 0%, #6366f1 100%)',
    targetKind: 'image',
  },
  {
    id: 'comp-title-space',
    category: 'composition',
    title: '顶部留白封面构图',
    subtitle: '上方 30% 干净留白，方便后续叠加大字标题',
    badge: '封面专用',
    prompt: '竖屏封面构图，主体位于画面中下部，上方保留 30% 干净柔和留白区域用于排版大标题',
    gradient: 'linear-gradient(135deg, #ec4899 0%, #8b5cf6 100%)',
    targetKind: 'image',
  },
  {
    id: 'comp-top-flatlay',
    category: 'composition',
    title: '俯拍桌面开箱',
    subtitle: '90° 俯拍视角，适合工具测评/好物清单',
    badge: '开箱',
    prompt: '90 度垂直俯拍桌面构图，物品井然有序排布，干净自然光影，强实用质感',
    gradient: 'linear-gradient(135deg, #14b8a6 0%, #0284c7 100%)',
    targetKind: 'image',
  },

  // 节奏
  {
    id: 'rhythm-hook-3s',
    category: 'rhythm',
    title: '3 秒黄金钩子快推',
    subtitle: '开场即高能特写推进，快速锁住短视频完播率',
    badge: '高完播',
    prompt: '开场迅速推近至主体面部或核心产品特写，节奏明快利落，前 3 秒制造强烈视觉冲击',
    gradient: 'linear-gradient(135deg, #e11d48 0%, #f97316 100%)',
    targetKind: 'video',
  },
  {
    id: 'rhythm-smooth-dolly',
    category: 'rhythm',
    title: '丝滑一镜到底推进',
    subtitle: '稳定器慢推，沉浸展示空间与人物状态',
    badge: '电影运镜',
    prompt: '电影轨道稳定器缓慢平稳向前推进，镜头连贯流畅，背景视差自然流动',
    gradient: 'linear-gradient(135deg, #7c3aed 0%, #2563eb 100%)',
    targetKind: 'video',
  },
  {
    id: 'rhythm-orbit-showcase',
    category: 'rhythm',
    title: '环绕展示运镜',
    subtitle: '180° 环绕突出产品立体感与主体气场',
    badge: '产品展示',
    prompt: '围绕主体平滑匀速 180 度环绕拍摄，高光随角度自然扫过材质表面',
    gradient: 'linear-gradient(135deg, #0ea5e9 0%, #10b981 100%)',
    targetKind: 'video',
  },
  {
    id: 'rhythm-emotional-slow',
    category: 'rhythm',
    title: '情绪慢动作特写',
    subtitle: '微表情与细节慢放，增强故事感染力',
    badge: '情绪故事',
    prompt: '柔和慢动作拍摄，细腻捕捉人物眼神变化、衣角微动与空气光尘，节奏舒缓克制',
    gradient: 'linear-gradient(135deg, #f59e0b 0%, #ec4899 100%)',
    targetKind: 'video',
  },

  // 特效
  {
    id: 'effect-volumetric-light',
    category: 'effect',
    title: '丁达尔体积光束',
    subtitle: '穿过窗棂或空气的柔和光柱，瞬间拉满质感',
    badge: '光影',
    prompt: '柔和丁达尔体积光束斜射入画面，空气中漂浮细微发光微尘，氛围感极强',
    gradient: 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 45%, #1e293b 100%)',
    targetKind: 'video',
  },
  {
    id: 'effect-bokeh-glow',
    category: 'effect',
    title: '梦幻霓虹散景',
    subtitle: '背景光斑圆润流动，突出前景主体',
    badge: '氛围',
    prompt: '背景柔焦光斑与细腻霓虹散景，边缘柔和辉光，电影变宽镜头自然炫光',
    gradient: 'linear-gradient(135deg, #a855f7 0%, #ec4899 50%, #38bdf8 100%)',
    targetKind: 'video',
  },
  {
    id: 'effect-film-grain',
    category: 'effect',
    title: '复古胶片微颗粒',
    subtitle: '真实胶片有机质感，去除塑料 AI 味',
    badge: '去 AI 味',
    prompt: '细腻 35mm 胶片微颗粒与自然暗角，真实光学色散与自然色彩过渡，告别塑料感',
    gradient: 'linear-gradient(135deg, #475569 0%, #94a3b8 50%, #cbd5e1 100%)',
    targetKind: 'video',
  },
];

export const IMAGE_PROMPT_STARTERS: Array<{ label: string; text: string }> = [
  {
    label: '产品主视觉封面',
    text: '高端商业摄影，主角产品置于干净现代桌面中央，柔和侧逆光勾勒质感边缘，顶部留白便于排版标题，8K 超清',
  },
  {
    label: '人物口播真实场景',
    text: '年轻主理人坐在温暖阳光书房桌前，眼神真诚自然看向镜头，背景书架与绿植浅景深虚化，35mm 写实人像',
  },
  {
    label: '痛点对比前/后场景',
    text: '电影级对比画面，左侧凌乱焦灼的办公桌与冷色调，右侧整洁高效工作台与温暖日光，清晰视觉故事感',
  },
  {
    label: '剧情分镜情绪特写',
    text: '电影近景特写，自然窗光洒在人物侧脸，细微表情传递真实情绪，浅景深电影构图，柔和胶片影调',
  },
];

export const VIDEO_CAMERA_TEMPLATES: Array<{ label: string; text: string }> = [
  { label: '缓慢推进', text: '镜头平稳缓慢向前推进，聚焦主体细节与微表情，光影自然流动' },
  { label: '环绕展示', text: '摄像机围绕主体平滑环绕 120 度，金属与玻璃高光自然扫过表面' },
  { label: '轻微手持跟拍', text: '自然纪录片式轻微手持跟拍，主体动作连贯流畅，真实物理动态' },
  { label: '横移揭示', text: '镜头从前景虚化物体后缓缓横移拉出，逐步揭示完整场景与主角' },
  { label: '固定机位微动', text: '固定机位保持画面稳重，光影、微风与人物细节产生自然细腻的动态变化' },
];

export const SCRIPT_PROMPT_STARTERS: Array<{ label: string; text: string }> = [
  {
    label: '产品卖点 3 秒钩子',
    text: '【痛点钩子】你是不是每天还在花 2 小时做重复整理？\n【方案揭示】直接看这套一键自动化流程，30 秒搞定全套内容排期。\n【行动引导】点击主页体验同款工作流。',
  },
  {
    label: '个人起号爆款口播',
    text: '【反常识开场】90% 新手起号没流量，其实根本不是内容不好，而是前 3 秒没给观众留下理由。\n【拆解三步】第一看封面焦点，第二看痛点共鸣，第三看结尾互动钩子。',
  },
  {
    label: '角色与场景视觉设定',
    text: '主角设定：28 岁创意设计师，身穿浅米色针织衫，气质干净真诚；场景设定：午后阳光充沛的极简木质工作室，柔和暖调电影光影，所有分镜保持一致服装与光线。',
  },
  {
    label: '三镜情绪短片骨架',
    text: '镜头1（建立）：傍晚窗边特写，忙碌后的疲惫神情。\n镜头2（转折）：打开工具后流程井井有条，眼神亮起。\n镜头3（收尾）：轻松端起咖啡微笑收尾，字幕打出核心主张。',
  },
];

export function appendPromptClause(current: string | undefined, clause: string): string {
  const base = (current ?? '').trim();
  const next = clause.trim();
  if (!next) return base;
  if (!base) return next;
  if (base.includes(next)) return base;
  const sep = /[，,。；;！？!?\n]$/.test(base) ? ' ' : '，';
  return `${base}${sep}${next}`;
}
