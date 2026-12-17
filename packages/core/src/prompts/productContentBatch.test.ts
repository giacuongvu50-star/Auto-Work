import { describe, expect, it } from 'vitest';
import { MARKETING_GROUNDING_RULES } from './marketingMethods';
import {
  PRODUCT_CONTENT_BATCH_LIMIT,
  parseProductContentBatchPlan,
  parseProductContentDraft,
  productContentBatchPrompt,
  productContentDraftPrompt,
  type ProductContentFactSheet,
  type ProductContentMatrixItem,
} from './productContentBatch';

const sheet: ProductContentFactSheet = {
  name: '轻量通勤防晒外套',
  category: '服装/外套',
  audiences: ['每天通勤 30–60 分钟的骑车上班族'],
  problems: ['通勤暴晒、普通防晒衣闷热、外套占包'],
  differentiators: ['轻薄、可收纳', '冰感面料'],
  specs: 'S–XL，四色；UPF 标注待检测报告确认',
  assets: ['主图、模特图、收纳图、通勤场景图（实拍）'],
  forbidden: ['不承诺美白、100% 防晒，不使用“最”'],
  confirmedClaims: ['轻薄可收纳（有实测重量/收纳图）'],
  unavailableClaims: ['UPF50+（待检测报告）'],
  goal: '小红书图文 + 抖音短视频，共 3 条',
};

const item: ProductContentMatrixItem = {
  id: 'm1',
  angle: '通勤暴晒',
  audience: '骑车上班族',
  channel: 'xiaohongshu',
  format: 'note',
  hook: '每天骑车 40 分钟，手臂和脸不是一个颜色之后，我开始把防晒外套放包里。',
  keyMessage: '轻薄可收纳，通勤路上不闷',
  proof: '收纳图与材质说明',
  assetNeeds: ['主图', '收纳图'],
};

describe('商品内容批量生成契约', () => {
  it('矩阵提示词带营销事实约束、渠道清单和 JSON 契约', () => {
    const prompt = productContentBatchPrompt(sheet);
    expect(prompt).toContain(MARKETING_GROUNDING_RULES);
    expect(prompt).toContain('轻量通勤防晒外套');
    expect(prompt).toContain('生成 6 条矩阵');
    expect(prompt).toContain('xiaohongshu(小红书)');
    expect(prompt).toContain('只输出 JSON');
    expect(prompt).toContain('unknownFacts');
  });

  it('批量条数限制在 3–12 条', () => {
    expect(productContentBatchPrompt(sheet, 1)).toContain('生成 3 条矩阵');
    expect(productContentBatchPrompt(sheet, 99)).toContain(`生成 ${PRODUCT_CONTENT_BATCH_LIMIT} 条矩阵`);
    expect(productContentBatchPrompt(sheet, NaN)).toContain('生成 6 条矩阵');
  });

  it('单条提示词带选中矩阵项，并要求素材类型与形式匹配', () => {
    const prompt = productContentDraftPrompt(sheet, item);
    expect(prompt).toContain('只生成下面这一条');
    expect(prompt).toContain('通勤暴晒');
    expect(prompt).toContain('video_script 用 video，其余用 images');
  });

  it('解析矩阵：允许代码围栏，保留未知项和阻塞问题', () => {
    const raw = '```json\n' + JSON.stringify({
      matrix: [
        { ...item, format: 'note', channel: 'xiaohongshu' },
        { ...item, id: 'm2', angle: '收纳便携', audience: '小包通勤', channel: 'douyin', format: 'video_script', hook: '包里只剩一个手机的位置，这件外套还能塞进去。' },
      ],
      unknownFacts: ['UPF50+ 待检测报告'],
      blockingQuestions: [],
    }) + '\n```';
    const plan = parseProductContentBatchPlan(raw);
    expect(plan.matrix).toHaveLength(2);
    expect(plan.matrix[1]).toMatchObject({ id: 'm2', channel: 'douyin', format: 'video_script' });
    expect(plan.unknownFacts).toEqual(['UPF50+ 待检测报告']);
  });

  it.each([
    ['空矩阵', { matrix: [], unknownFacts: [], blockingQuestions: [] }],
    ['超过上限', { matrix: Array.from({ length: PRODUCT_CONTENT_BATCH_LIMIT + 1 }, (_, i) => ({ ...item, id: `m${i}`, hook: `开头${i}` })) }],
    ['未知渠道', { matrix: [{ ...item, channel: 'weibo' }] }],
    ['渠道不支持的形式', { matrix: [{ ...item, channel: 'zhihu', format: 'note' }] }],
    ['重复的角度/人群/渠道/形式', { matrix: [item, { ...item, id: 'm2', hook: '另一个开头' }] }],
    ['重复的开头', { matrix: [item, { ...item, id: 'm2', angle: '收纳便携' }] }],
  ])('拒绝不合法的矩阵：%s', (_label, value) => {
    expect(() => parseProductContentBatchPlan(JSON.stringify(value))).toThrow();
  });

  it('解析单条内容，并拒绝素材类型不匹配', () => {
    const raw = JSON.stringify({
      channel: 'xiaohongshu', format: 'note', audience: '骑车上班族', angle: '通勤暴晒',
      title: '通勤防晒外套', body: '只写事实。', hashtags: ['通勤穿搭'], coverIdea: '收纳图',
      mediaKind: 'images', mediaPlan: ['主图', '收纳图'], claimsUsed: ['轻薄可收纳'],
      unknownFacts: ['UPF50+ 待检测报告'], complianceRisks: ['避免 100% 防晒'], assetNeeds: ['主图'],
    });
    expect(parseProductContentDraft(raw)).toMatchObject({ channel: 'xiaohongshu', format: 'note', mediaKind: 'images' });
    expect(() => parseProductContentDraft(JSON.stringify({ ...JSON.parse(raw), format: 'video_script', mediaKind: 'images' }))).toThrow('素材类型与内容形式不匹配');
    expect(() => parseProductContentDraft(JSON.stringify({ ...JSON.parse(raw), body: '' }))).toThrow('正文不能为空');
  });
});
