export type CopyOptimizationContext = 'personal' | 'product' | 'personal_video' | 'product_video';
type Choice = { id: string; title: string; hint: string; instruction: string };

const title: Choice = { id: 'title', title: '标题', hint: '让主题和看点一眼可见', instruction: '标题准确对应内容，突出具体看点，不夸大效果或编造数字。' };
const structure: Choice = { id: 'structure', title: '内容结构', hint: '理顺顺序，删掉重复内容', instruction: '理顺内容顺序与衔接，删减重复和空话，保留必要事实与边界。' };
const tone: Choice = { id: 'tone', title: '个人表达', hint: '保留自己的语气和感受', instruction: '保留创作者的说话习惯、立场与具体感受，减少模板腔，不编造亲身经历或强加人设。' };
const value: Choice = { id: 'value', title: '产品卖点', hint: '说清产品能帮用户做什么', instruction: '把已提供的产品能力与具体需求连接起来，不添加未经提供的功能、效果或体验。' };
const action: Choice = { id: 'action', title: '行动引导', hint: '让感兴趣的人知道下一步', instruction: '使用资料中已有的入口或自然互动，不虚构链接、优惠、试用或承诺。' };
const videoChoices: Choice[] = [
  { id: 'opening', title: '开场吸引力', hint: '用画面或一句话尽快进入情境', instruction: '优化开场画面、动作或第一句台词，让观众尽快进入情境；不强加悬念、冲突或夸张承诺。' },
  { id: 'structure', title: '叙事节奏', hint: '让镜头顺序、停顿和转折更自然', instruction: '调整镜头顺序、停留时长与转折，减少重复铺垫，保留用户指定时长和叙事目标。' },
  { id: 'shots', title: '镜头与动作', hint: '把人物动作和画面衔接写清楚', instruction: '细化各镜头中的人物动作、场景、景别和衔接，保持连续性与可制作性；输出对应成片脚本，不把复刻成片改写成拍摄或剪辑教程。' },
  { id: 'sound', title: '声音与台词', hint: '协调口播、环境声和音乐节奏', instruction: '调整台词、旁白、环境声和音乐与画面的配合；尊重不口播或保留环境声等要求，不捏造参考原声和未提供的对白。' },
  tone,
  { id: 'title', title: '标题与封面', hint: '突出这条视频真正的看点', instruction: '让发布标题和封面建议对应实际脚本看点，不改成工具介绍，不夸大或虚构成片效果。' },
  { id: 'ending', title: '结尾余味', hint: '让故事、情绪或观点自然收住', instruction: '按现有故事、情绪或观点自然收尾，可留白，不强行总结、推销或要求关注。' },
];
const personalChoices: Choice[] = [
  { id: 'angle', title: '切入角度', hint: '突出这次经历或观点的独特之处', instruction: '围绕用户想表达的经历或观点选择具体切口，不套用产品痛点和卖点框架。' }, title,
  { id: 'opening', title: '开头', hint: '从具体场景或感受进入', instruction: '减少铺垫，从已有场景、细节或感受进入，不编造冲突。' },
  { id: 'detail', title: '具体细节', hint: '让经历、观察和感受更鲜明', instruction: '用已有信息写清具体观察和感受；缺失的亲身经历不能编造。' }, structure, tone,
  { id: 'ending', title: '自然收尾', hint: '保留余味，不硬凑总结', instruction: '围绕经历或观点自然结束，不强加推销、关注或评论引导。' },
];
const productChoices: Choice[] = [
  { id: 'angle', title: '切入角度', hint: '换个更贴近用户需求的切入点', instruction: '围绕当前任务与已提供的产品信息选择具体需求切口，保持主题相关。' }, title,
  { id: 'opening', title: '开头', hint: '更快进入场景，减少铺垫', instruction: '从具体使用场景或问题进入，让读者尽早知道与自己有什么关系。' },
  value, structure,
  { id: 'tone', title: '表达语气', hint: '自然易懂，更符合平台习惯', instruction: '减少模板腔、术语和生硬推销，符合平台语境，不编造使用体验。' }, action,
];

export function copyOptimizationConfig(context: CopyOptimizationContext) {
  const video = context.endsWith('_video');
  const personal = context.startsWith('personal');
  return {
    video,
    choices: video ? (personal ? videoChoices : [...videoChoices.filter(c => c.id !== 'tone' && c.id !== 'ending'), value, action]) : personal ? personalChoices : productChoices,
    contextInstruction: `${personal ? '当前是个人起号创作，围绕用户的经历、表达和创作目标，不套用产品营销框架。' : '当前是产品推广创作，以已提供的产品事实和用户创作目标为依据。'}${video ? '优化对象是视频成片脚本，结合镜头、动作、声音和节奏，不把成片复刻目标改成拍摄剪辑教程；未经实际分析，不声称已理解参考视频。' : '优化对象是图文内容，保留用户明确的主题与表达目标。'}`,
    automaticHint: video ? '结合这条脚本的开场、节奏、画面和声音，找出最需要改的部分。' : personal ? '结合这篇内容的表达、细节和结构，找出最需要改的部分。' : '结合产品信息和当前方案，找出最需要改的部分。',
    placeholder: video ? (personal ? '例如：保留我想复刻的效果，开场更直接，动作衔接自然，保留环境声，不加口播。' : '例如：开场直接展示使用场景，操作镜头写清楚，旁白简短一些。') : personal ? '例如：保留我的语气，多写具体感受，结尾别强行总结或求关注。' : '例如：保留现在的开头，产品操作写具体一点，语气别太像广告。',
  };
}

export function buildCopyOptimizationInstruction(context: CopyOptimizationContext, selected: string[], automatic: boolean, note: string) {
  const config = copyOptimizationConfig(context);
  const directives = automatic
    ? ['优化方式：帮我判断。结合当前创作目标与方案，自行判断最需要改善的部分，保留已有优点，没有依据不强行改写。']
    : config.choices.filter(choice => selected.includes(choice.id)).map(choice => `${choice.title}：${choice.instruction}`);
  if (!directives.length && !note.trim()) return '';
  return [config.contextInstruction, '补充要求优先于选项；明确排除的内容须从全文移除，其余未选部分尽量保留。', ...directives,
    ...(note.trim() ? [`用户补充要求（优先遵循）：${note.trim()}`] : []),
  ].join('\n');
}
