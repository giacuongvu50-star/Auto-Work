import type { PlanTask } from '../types';

/** 图片创作建议只是可编辑方向，事实仍以任务与正文为准。 */
export function imageIdeaSuggestions(task: Pick<PlanTask, 'topic' | 'angle' | 'goal'>) {
  const topic = task.topic.trim();
  if (!topic) return [];
  const context = [task.angle && `切入角度：${task.angle}`, task.goal && `目标：${task.goal}`].filter(Boolean).join('。');
  const make = (id: string, title: string, description: string, direction: string) => ({
    id, title, description,
    intent: `围绕「${topic}」制作图片。${context ? context + '。' : ''}${direction}`,
  });
  if (/自拍|肖像|人像|人物照/.test(topic)) return [
    make('natural', '自然生活感', '自然光与真实皮肤细节，保留人物设定。', '沿用已确认的人物、服装和场景，像手机原相机拍到的自然瞬间，保留皮肤纹理与细碎发丝，不自行指定年龄或性别。'),
    make('portrait', '突出神态', '让表情、视线和面部光线成为重点。', '聚焦任务中的人物神态，背景简洁、光线自然，不新增人物身份或经历。'),
    make('environment', '人物与环境', '用场景交代人物所处的生活情境。', '沿用已确认的场景与人物关系，构图兼顾人物和环境，不添加未确认的背景故事。'),
  ];
  if (/报价|价格|成本|预算|对比|区别/.test(topic)) return [
    make('compare', '做一张对比图', '并列呈现差异，让比较依据一眼清楚。', '根据正文已确认的比较维度安排左右构图，准确数字和文字另行排版，不编造价格或结果。'),
    make('breakdown', '拆成组成部分', '把影响因素或内容组成画清楚。', '只使用任务与正文明确的因素，用分组、位置和大小表达关系，不凭空补出比例或数据。'),
    make('checklist', '整理成检查清单', '把读者需要确认的事项有序呈现。', '从正文提取可操作的核对事项，图形配合清晰文字排版，不添加承诺或虚构案例。'),
  ];
  return [
    make('focus', '突出一个重点', `围绕「${topic}」选一个主要画面。`, '用一个明确主体解释任务最重要的观点，保留用户指定画风，不加入无关人物或道具。'),
    make('explain', '把关系画清楚', '用结构、位置或步骤帮助读者理解。', '根据已有正文选择流程、结构或关系示意，准确文字单独排版；未提供的界面和事实不伪装成真实截图。'),
    make('series', '做成系列配图', '每张表达一个要点，统一画风和配色。', '按正文要点安排图片顺序，每张只讲一个重点，整组保持统一主体设定与配色，不编造素材证据。'),
  ];
}
