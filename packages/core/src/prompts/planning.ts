import type { Line } from '../types';

export type PlanningAdjustment = 'positioning' | 'audience' | 'topics' | 'channels' | 'cadence' | 'other';

export function planningAdjustmentOptions(line: Line): { id: PlanningAdjustment; label: string }[] {
  return [
    { id: 'positioning', label: line === 'personal' ? '账号定位与人设' : '一句话定位' },
    { id: 'audience', label: line === 'personal' ? '我的特点与差异' : '目标人群' },
    { id: 'topics', label: '内容方向' },
    { id: 'channels', label: '发布渠道' },
    { id: 'cadence', label: '发布节奏与投入' },
    { id: 'other', label: '其他，或还没想清楚' },
  ];
}

export function planningAdjustmentRequest(line: Line, part: PlanningAdjustment): string {
  const label = planningAdjustmentOptions(line).find(option => option.id === part)!.label;
  return `我想讨论当前${line === 'personal' ? '账号' : '产品'}方向中的「${label}」。请结合当前已保存的方向，先问我这一部分最想改什么，并给出两三个具体、容易选择的建议，也允许我自由补充。一次只问一个问题，先讨论，等我明确选择后再决定下一步。`;
}

/** 用户点击当前步骤后发送的明确请求，页面打开和步骤切换不会发送。 */
export function planningRequest(line: Line, action: 'profile' | 'analysis' | 'direction' | 'discuss' | 'plan', trackName?: string): string {
  switch (action) {
    case 'profile': return line === 'product'
      ? '我想完善当前产品档案。先根据已有资料帮我梳理，一次问我一个需要补充的问题。'
      : '我想完善当前个人档案。先聊聊我的兴趣、擅长和可投入的时间，一次问我一个问题。';
    case 'analysis': return line === 'product'
      ? '请根据当前产品档案诊断产品，帮我找出最值得先解决的问题，说明依据。'
      : '请根据当前个人档案推荐适合我的赛道，用通俗例子描述各个方向，先让我选择。';
    case 'direction': return line === 'product'
      ? '请根据当前产品档案和诊断生成推广策略，信息不足时一次问我一个问题。生成后留待我核对确认。'
      : trackName
        ? `我选定赛道${JSON.stringify(trackName)}，请根据当前个人档案生成账号定位方案，生成后留待我核对确认。`
        : '请帮我选择适合的赛道，选定后再生成账号定位方案，生成后留待我核对确认。';
    case 'discuss': return '我想讨论当前定位与规划。先简短概括已有方向，再问我最想调整的一个地方。';
    case 'plan': return '我想开始安排内容。请先和我讨论第一批做什么、能投入多少时间，一次只问一个问题；确定安排后再由我明确提出创建计划。';
  }
}
