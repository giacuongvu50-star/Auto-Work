import { BLOCKING_COMPLIANCE_KINDS, checkComplianceForChannel } from '../../publishing/review/compliance';
import type { CreativeHotItem, CreativeHotSnapshot } from '../../providers/creativeHotlists';
import type { TopicDimension, TopicDirection, TopicSuggestion } from './topic-discovery';

/**
 * 机会分析：把「榜单 + 建议」变成可解释的维度标签。
 *
 * 原则：
 * - 竞争/时效只从真实快照和真实相关作品计算；样本不足就写样本不足。
 * - 相关度不假装打分：有热点依据、有检索词命中、或只是普通选题，分别说清楚。
 * - 风险只做发布前预检，不替代完整的合规审核。
 * - 不生成单一总分；排序仍由上层按相关度/时效/竞争/制作匹配组合决定。
 */
export interface TopicAnalysisInput {
  suggestions: TopicSuggestion[];
  direction: TopicDirection;
  snapshot?: CreativeHotSnapshot;
  history?: CreativeHotSnapshot[];
  materials: { id: string; title: string; type: string }[];
  now?: number;
}

export function analyzeTopicSuggestions(input: TopicAnalysisInput): TopicSuggestion[] {
  const now = input.now ?? Date.now();
  const analyzed: TopicSuggestion[] = input.suggestions.map(suggestion => {
    const matched = matchedItems(suggestion, input.snapshot);
    const sourceKind = matched.length && input.snapshot?.sourceKind === 'creator'
      ? 'creator'
      : matched.length
        ? 'public'
        : 'none';
    return {
      ...suggestion,
      sourceKind,
      dimensions: [
        relevanceDimension(suggestion, input.direction, matched, sourceKind),
        timelinessDimension(input.snapshot, input.history, input.direction.platform, matched, now),
        competitionDimension(matched),
        productionDimension(suggestion, input.direction, input.materials),
        riskDimension(suggestion, input.direction),
      ],
    };
  });
  // 确定性排序：相关度 > 时效 > 竞争 > 制作匹配，高风险降级；同分保持模型原始顺序。
  // 这是排序规则，不是展示给用户的「热度分」——界面上仍然只有维度标签和证据。
  return analyzed
    .map((suggestion, index) => ({ suggestion, index, rank: opportunityRank(suggestion) }))
    .sort((a, b) => b.rank - a.rank || a.index - b.index)
    .map(entry => entry.suggestion);
}

function opportunityRank(suggestion: TopicSuggestion): number {
  const tone = (key: TopicDimension['key']) => suggestion.dimensions?.find(dimension => dimension.key === key)?.tone ?? 'unknown';
  const weight = (key: TopicDimension['key']): number => {
    const value = tone(key);
    if (key === 'relevance') return value === 'positive' ? 30 : value === 'warning' ? -10 : 0;
    if (key === 'timeliness') return value === 'positive' ? 8 : value === 'warning' ? -5 : 0;
    if (key === 'competition') return value === 'positive' ? 6 : value === 'warning' ? -3 : 0;
    if (key === 'production') return value === 'positive' ? 5 : value === 'warning' ? -4 : 0;
    return value === 'warning' ? -20 : 0;
  };
  return weight('relevance') + weight('timeliness') + weight('competition') + weight('production') + weight('risk');
}

function matchedItems(suggestion: TopicSuggestion, snapshot?: CreativeHotSnapshot): CreativeHotItem[] {
  if (!snapshot) return [];
  return snapshot.items.filter(item => suggestion.sourceIds.includes(item.id));
}

function relevanceDimension(suggestion: TopicSuggestion, direction: TopicDirection, matched: CreativeHotItem[], sourceKind: 'creator' | 'public' | 'none'): TopicDimension {
  const text = `${suggestion.title} ${suggestion.angle}`;
  const keywordHits = direction.keywords.filter(keyword => text.includes(keyword));
  const keywordNote = keywordHits.length ? `命中检索词：${keywordHits.join('、')}` : '未字面命中检索词，按语义相关性判断';
  if (matched.length) {
    return {
      key: 'relevance',
      label: '相关度',
      tone: 'positive',
      detail: `有 ${matched.length} 条${sourceKind === 'creator' ? '创作中心' : '公开榜'}热点依据；${keywordNote}。`,
      evidence: matched.slice(0, 3).map(item => item.title),
    };
  }
  if (suggestion.sourceIds.length) {
    return {
      key: 'relevance',
      label: '相关度',
      tone: 'neutral',
      detail: `来自公开搜索线索，不是上榜证明；${keywordNote}。`,
    };
  }
  return {
    key: 'relevance',
    label: '相关度',
    tone: 'neutral',
    detail: `普通选题：没有借用热点排名，依据你的方向和素材判断；${keywordNote}。`,
  };
}

function timelinessDimension(snapshot: CreativeHotSnapshot | undefined, history: CreativeHotSnapshot[] | undefined, platform: TopicDirection['platform'], matched: CreativeHotItem[], now: number): TopicDimension {
  if (!snapshot) {
    return { key: 'timeliness', label: '时效', tone: 'unknown', detail: '没有可用的热点依据，按普通选题处理。' };
  }
  if (snapshot.expiresAt <= now) {
    return { key: 'timeliness', label: '时效', tone: 'warning', detail: '榜单快照已过期，不能当作当前趋势。' };
  }
  const source = snapshot.sourceKind === 'creator' ? '登录态创作中心' : '公开话题榜（非登录态）';
  const current = matched.find(item => item.rank !== undefined);
  const previous = current ? previousItem(history, platform, current) : undefined;
  if (current?.rank !== undefined && previous?.item.rank !== undefined) {
    const unit = current.rankKind === 'list-order' ? '列表位置' : '排名';
    const delta = previous.item.rank - current.rank;
    if (delta > 0) return { key: 'timeliness', label: '时效', tone: 'positive', detail: `较上次${unit}上升 ${delta} 位；来源：${source}。` };
    if (delta < 0) return { key: 'timeliness', label: '时效', tone: 'warning', detail: `较上次${unit}下降 ${Math.abs(delta)} 位；来源：${source}。` };
    return { key: 'timeliness', label: '时效', tone: 'neutral', detail: `较上次${unit}持平；来源：${source}。` };
  }
  return { key: 'timeliness', label: '时效', tone: 'neutral', detail: `首次记录，暂无趋势；来源：${source}。` };
}

function previousItem(history: CreativeHotSnapshot[] | undefined, platform: TopicDirection['platform'], item: CreativeHotItem): { snapshot: CreativeHotSnapshot; item: CreativeHotItem } | undefined {
  for (const snapshot of [...(history ?? [])].reverse()) {
    if (snapshot.platform !== platform) continue;
    const found = snapshot.items.find(candidate => candidate.id === item.id) ?? snapshot.items.find(candidate => candidate.title === item.title);
    if (found) return { snapshot, item: found };
  }
  return undefined;
}

function competitionDimension(matched: CreativeHotItem[]): TopicDimension {
  const works = matched.flatMap(item => item.relatedWorks ?? []);
  if (works.length >= 3) {
    const likes = median(works.map(work => work.likes).filter((value): value is number => value !== undefined));
    const followers = median(works.map(work => work.authorFollowers).filter((value): value is number => value !== undefined));
    if (likes !== undefined) {
      const tone = likes >= 5000 ? 'warning' : likes >= 500 ? 'neutral' : 'positive';
      const label = likes >= 5000 ? '竞争激烈' : likes >= 500 ? '已有一定竞争' : '互动门槛较低，可能有空间';
      const followerNote = followers === undefined ? '作者粉丝中位数未读取' : `作者粉丝中位数 ${formatCount(followers)}`;
      return {
        key: 'competition',
        label: '竞争',
        tone,
        detail: `${label}：${works.length} 条相关作品，点赞中位数 ${formatCount(likes)}，${followerNote}。`,
        evidence: works.slice(0, 3).map(work => work.title || work.url),
      };
    }
  }
  // 相关作品不够或没有点赞时，用话题行自带的参与/播放/视频量判断；仍然只给标签与证据。
  const competition = matched.map(item => item.competition).filter((value): value is NonNullable<typeof value> => Boolean(value));
  const videos = maxOf(competition.map(value => value.videos));
  const avgViews = maxOf(competition.map(value => value.avgViews));
  const participants = maxOf(competition.map(value => value.participants));
  const views = maxOf(competition.map(value => value.views));
  const metrics: string[] = [];
  if (views !== undefined) metrics.push(`播放/浏览 ${formatCount(views)}`);
  if (videos !== undefined) metrics.push(`视频 ${formatCount(videos)}条`);
  if (avgViews !== undefined) metrics.push(`稿均播放 ${formatCount(avgViews)}`);
  if (participants !== undefined) metrics.push(`${formatCount(participants)}人参与`);
  if (!metrics.length) {
    if (works.length) return { key: 'competition', label: '竞争', tone: 'unknown', detail: `样本不足：仅 ${works.length} 条相关作品（少于 3 条），页面也未提供参与/播放指标，不做竞争度结论。` };
    return { key: 'competition', label: '竞争', tone: 'unknown', detail: `样本不足（相关作品 ${works.length} 条，少于 3 条；话题页未提供参与/播放指标），不做竞争度结论。` };
  }
  // 阈值是启发式，不是平台官方口径：视频/参与量越大，说明现有供给越多。
  const saturated = (videos ?? 0) >= 100_000 || (participants ?? 0) >= 100_000 || (avgViews ?? 0) >= 1_000_000 || (videos === undefined && participants === undefined && (views ?? 0) >= 100_000_000);
  const some = (videos ?? 0) >= 10_000 || (participants ?? 0) >= 10_000 || (avgViews ?? 0) >= 100_000 || (videos === undefined && participants === undefined && (views ?? 0) >= 10_000_000);
  const tone = saturated ? 'warning' : some ? 'neutral' : 'positive';
  const label = saturated ? '竞争激烈' : some ? '已有一定竞争' : '供给较少，可能有空间';
  return {
    key: 'competition',
    label: '竞争',
    tone,
    detail: `${label}：${metrics.join('，')}；阈值按页面供给量做启发式判断，不是平台官方竞争度。`,
    evidence: matched.slice(0, 3).map(item => item.title),
  };
}

function maxOf(values: (number | undefined)[]): number | undefined {
  const present = values.filter((value): value is number => value !== undefined);
  return present.length ? Math.max(...present) : undefined;
}

function productionDimension(suggestion: TopicSuggestion, direction: TopicDirection, materials: { id: string; title: string; type: string }[]): TopicDimension {
  const usable = suggestion.materialIds.filter(id => materials.some(material => material.id === id));
  if (usable.length) {
    return { key: 'production', label: '制作匹配', tone: 'positive', detail: `可用 ${usable.length} 份现有素材；制作前仍会核对实际画面。` };
  }
  return {
    key: 'production',
    label: '制作匹配',
    tone: 'warning',
    detail: `当前没有可直接选用的素材，需要补充。制作条件：${direction.resources}。`,
  };
}

function riskDimension(suggestion: TopicSuggestion, direction: TopicDirection): TopicDimension {
  const report = checkComplianceForChannel(`${suggestion.title}\n${suggestion.angle}`, direction.platform);
  const blocking = report.issues.filter(issue => BLOCKING_COMPLIANCE_KINDS.has(issue.kind));
  if (blocking.length) {
    return {
      key: 'risk',
      label: '风险',
      tone: 'warning',
      detail: `命中 ${blocking.length} 个发布前需要处理的合规问题。`,
      evidence: blocking.slice(0, 3).map(issue => issue.term ?? issue.detail),
    };
  }
  return {
    key: 'risk',
    label: '风险',
    tone: 'neutral',
    detail: '未命中硬性违规词；发布前仍需完整合规检查（AI 生成内容标识、渠道软文红线）。',
  };
}

function median(values: number[]): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

function formatCount(value: number): string {
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1).replace(/\.0$/, '')}亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1).replace(/\.0$/, '')}万`;
  return String(Math.round(value));
}
