/**
 * 行业模板 registry + 5 模板种子(配套 docs/25-multi-profile-build-and-templates.md §6.2/§6.3)
 *
 * v1 简化:5 模板内嵌到 TS(不分离 JSON 文件),后续要 PR review 改单行业可拆。
 * 模板改 schemaVersion=2 即可触发 seed 升级(不删老数据)。
 */

export interface DiagnosisQuestion {
  key: string;
  prompt: string;
  placeholder?: string;
  required: boolean;
}

export interface TrackKeyword {
  track: string;
  keywords: string[];
  rationale: string;
}

export interface CompetitorAnchor {
  name: string;
  url?: string;
  differentiator: string;
}

export interface ContentFormula {
  name: string;
  structure: string;
  exampleTitle?: string;
}

export interface IndustryTemplate {
  slug: string;
  displayName: string;
  description: string;
  line: "product" | "personal" | "both";
  schemaVersion: number;
  diagnosisQuestions: DiagnosisQuestion[];
  trackKeywords: TrackKeyword[];
  competitorAnchors: CompetitorAnchor[];
  contentFormulas: ContentFormula[];
  complianceRedLines: string[];
  meta: {
    author: string;
    dogfoodedBy?: string[];
    updatedAt: number;
  };
}

export const INDUSTRY_TEMPLATES: readonly IndustryTemplate[] = [
  {
    slug: "beauty",
    displayName: "美妆",
    description: "美妆教程 / 彩妆测评 / 护肤成分解读",
    line: "both",
    schemaVersion: 1,
    diagnosisQuestions: [
      { key: "target_age", prompt: "目标用户年龄段", placeholder: "18-25 / 25-35 / 35+", required: true },
      { key: "skin_type", prompt: "主打肤质", placeholder: "油皮 / 干皮 / 混合 / 敏感肌", required: true },
      { key: "price_range", prompt: "价格带", placeholder: "平价(<¥100) / 中端(¥100-300) / 高端(>¥300)", required: true },
      { key: "existing_platforms", prompt: "已有平台账号", required: false },
    ],
    trackKeywords: [
      { track: "美妆教程", keywords: ["化妆教程", "新手化妆", "日常妆", "通勤妆", "约会妆"], rationale: "高搜索量,新手友好内容,长尾稳定" },
      { track: "彩妆测评", keywords: ["口红测评", "粉底液对比", "眼影盘", "气垫"], rationale: "种草属性强,转化路径短" },
      { track: "护肤成分", keywords: ["烟酰胺", "视黄醇", "玻尿酸", "氨基酸", "敏感肌修护"], rationale: "专业感,建立信任,适合长尾内容" },
    ],
    competitorAnchors: [
      { name: "深夜徐老师", differentiator: "成分党 + 测评深度 + 长图文风格" },
      { name: "骆王宇", differentiator: "彩妆教程 + 视频化" },
    ],
    contentFormulas: [
      { name: "成分解读", structure: "成分原理 + 适用人群 + 选购建议 + 推荐产品", exampleTitle: "烟酰胺到底怎么用?油皮亲妈还是干皮灾难?" },
      { name: "新手教程", structure: "工具准备 + 步骤拆解 + 注意事项 + 成品对比", exampleTitle: "5 分钟通勤妆,新手也能 hold 住" },
    ],
    complianceRedLines: [
      "禁用绝对化用语(最佳 / 第一 / 唯一)",
      "功效宣称需有依据,不可夸大",
      "医疗术语需有资质(皮肤病 / 治疗)",
      "AI 生成内容需标识",
    ],
    meta: { author: "M3 owner 推荐", dogfoodedBy: ["team-lead@"], updatedAt: Date.now() },
  },
  {
    slug: "consumer-electronics",
    displayName: "3C 数码",
    description: "开箱测评 / 选购指南 / 数码教程",
    line: "both",
    schemaVersion: 1,
    diagnosisQuestions: [
      { key: "product_category", prompt: "主营品类", placeholder: "手机 / 电脑 / 耳机 / 相机 / 智能穿戴", required: true },
      { key: "target_audience", prompt: "目标用户", placeholder: "极客 / 普通消费者 / 商务", required: true },
      { key: "price_range", prompt: "客单价带", placeholder: "<¥1000 / ¥1000-5000 / ¥5000+", required: true },
    ],
    trackKeywords: [
      { track: "开箱测评", keywords: ["新品开箱", "深度评测", "对比测评", "长期使用"], rationale: "3C 用户决策周期长,需要可信度" },
      { track: "选购指南", keywords: ["选购攻略", "避坑指南", "性价比", "横评"], rationale: "搜索量大,长尾内容,转化路径清晰" },
      { track: "教程技巧", keywords: ["使用技巧", "隐藏功能", "设置教程"], rationale: "建立专业感,涨粉利器" },
    ],
    competitorAnchors: [
      { name: "老师好我叫何同学", differentiator: "深度视频 + 故事化 + 年轻化" },
      { name: "极客湾", differentiator: "硬核测评 + 数据驱动" },
    ],
    contentFormulas: [
      { name: "横评对比", structure: "产品 A/B/C 介绍 + 参数对比 + 实测 + 选购建议", exampleTitle: "5000 元档手机横评:谁是真王者?" },
      { name: "选购攻略", structure: "需求拆解 + 预算分配 + 推荐产品 + 避坑点", exampleTitle: "2026 笔记本选购攻略:不踩这 5 个坑" },
    ],
    complianceRedLines: [
      "客观参数需准确,不得伪造跑分",
      "对比测评需公平(不能只挑好的对比)",
      "AI 生成内容需标识",
    ],
    meta: { author: "M3 owner 推荐", updatedAt: Date.now() },
  },
  {
    slug: "mother-baby",
    displayName: "母婴",
    description: "育儿经验 / 母婴好物 / 亲子生活",
    line: "personal",
    schemaVersion: 1,
    diagnosisQuestions: [
      { key: "baby_age", prompt: "宝宝月龄", placeholder: "0-6m / 6-12m / 1-2y / 2-3y / 3y+", required: true },
      { key: "parent_role", prompt: "家长身份", placeholder: "妈妈 / 爸爸 / 祖辈", required: true },
      { key: "city_tier", prompt: "城市", placeholder: "一线 / 新一线 / 二线 / 三四线", required: false },
    ],
    trackKeywords: [
      { track: "育儿经验", keywords: ["新生儿护理", "辅食添加", "早教", "疫苗", "发烧护理"], rationale: "新手父母刚需,搜索量大" },
      { track: "母婴好物", keywords: ["母婴用品", "奶瓶", "纸尿裤", "玩具", "童装"], rationale: "种草 + 测评,转化路径成熟" },
      { track: "亲子生活", keywords: ["亲子日常", "vlog", "宝宝成长"], rationale: "情感共鸣,涨粉" },
    ],
    competitorAnchors: [
      { name: "年糕妈妈", differentiator: "专业育儿知识 + 信任感" },
      { name: "小小包麻麻", differentiator: "好物测评 + 实测" },
    ],
    contentFormulas: [
      { name: "经验分享", structure: "场景描述 + 问题分析 + 解决方案 + 个人心得", exampleTitle: "宝宝发烧 38.5℃ 怎么办?新手妈妈经验总结" },
      { name: "好物测评", structure: "需求场景 + 多产品对比 + 实测 + 推荐", exampleTitle: "5 款热门奶瓶横评,谁才是新生儿首选?" },
    ],
    complianceRedLines: [
      "医疗建议需有医生背书或明确标注",
      "母婴用品需符合国标(GB)",
      "AI 生成内容需标识",
      "禁用诱导消费话术(必须买 / 千万不能错过)",
    ],
    meta: { author: "M3 owner 推荐", updatedAt: Date.now() },
  },
  {
    slug: "local-life",
    displayName: "本地生活",
    description: "本地探店 / 城市攻略 / 旅行 vlog",
    line: "personal",
    schemaVersion: 1,
    diagnosisQuestions: [
      { key: "city", prompt: "所在城市", placeholder: "上海 / 杭州 / 成都 / ...", required: true },
      { key: "content_style", prompt: "内容风格", placeholder: "美食探店 / 城市攻略 / 旅行 vlog / 街拍", required: true },
      { key: "budget_range", prompt: "客单价位", placeholder: "平价(<¥100/人) / 中端(¥100-300) / 高端(>¥300)", required: false },
    ],
    trackKeywords: [
      { track: "美食探店", keywords: ["探店", "美食推荐", "必吃", "隐藏宝藏", "私藏"], rationale: "高互动,本地流量精准" },
      { track: "城市攻略", keywords: ["citywalk", "周末去哪儿", "小众", "一日游"], rationale: "搜索量稳定,长尾内容" },
      { track: "旅行 vlog", keywords: ["vlog", "攻略", "住宿", "交通"], rationale: "涨粉利器" },
    ],
    competitorAnchors: [
      { name: "盗月社食遇记", differentiator: "探店 + 故事化" },
      { name: "绵羊料理", differentiator: "家常菜教程 + 亲切感" },
    ],
    contentFormulas: [
      { name: "探店", structure: "位置 + 环境 + 推荐菜 + 人均 + 适合场景", exampleTitle: "藏在胡同里的 5 家私房菜,本地人才知道" },
      { name: "citywalk", structure: "路线 + 节点 + 美食 + 交通 + 拍照机位", exampleTitle: "上海法租界 3 小时 citywalk 路线" },
    ],
    complianceRedLines: [
      "商家合作需明确标注(广告 / 探店)",
      "AI 生成图片需标识",
      "不诋毁同行商家",
    ],
    meta: { author: "M3 owner 推荐", updatedAt: Date.now() },
  },
  {
    slug: "ai-tools",
    displayName: "AI 工具评测",
    description: "AI 工具测评 / 教程 / 行业观察",
    line: "both",
    schemaVersion: 1,
    diagnosisQuestions: [
      { key: "tool_category", prompt: "评测品类", placeholder: "LLM / 图像 / 视频 / 编程 / 办公", required: true },
      { key: "target_user", prompt: "目标用户", placeholder: "开发者 / 设计师 / 运营 / 普通用户", required: true },
      { key: "depth", prompt: "内容深度", placeholder: "快讯 / 深度评测 / 教程 / 行业观察", required: true },
    ],
    trackKeywords: [
      { track: "工具测评", keywords: ["AI 工具", "效率工具", "测评", "对比", "推荐"], rationale: "高搜索量,工具属性天然适合种草" },
      { track: "教程", keywords: ["使用教程", "Prompt", "工作流", "进阶"], rationale: "涨粉 + 留存" },
      { track: "行业观察", keywords: ["AI 行业", "趋势", "深度分析", "观点"], rationale: "建立专家感,获取高质量关注" },
    ],
    competitorAnchors: [
      { name: "秋叶 PPT", differentiator: "教程 + 易懂" },
      { name: "宝玉", differentiator: "深度 + 前沿 + Twitter 翻译" },
    ],
    contentFormulas: [
      { name: "工具测评", structure: "工具介绍 + 核心功能 + 实测 + 适用场景 + 替代品", exampleTitle: "Claude Code vs Cursor:谁是 2026 程序员首选?" },
      { name: "教程", structure: "场景需求 + 工具选择 + 步骤拆解 + 效果展示", exampleTitle: "5 分钟用 AI 写一份专业周报" },
    ],
    complianceRedLines: [
      "赞助 / 合作需明确标注",
      "不夸大工具能力(尤其 AI 视频 / 图像)",
      "评测需有真实测试,不能只基于厂商资料",
      "AI 生成内容需标识",
    ],
    meta: { author: "M3 owner 推荐", dogfoodedBy: ["team-ai@"], updatedAt: Date.now() },
  },
];

export function getTemplateBySlug(slug: string): IndustryTemplate | undefined {
  return INDUSTRY_TEMPLATES.find((t) => t.slug === slug);
}
