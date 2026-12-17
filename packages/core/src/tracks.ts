import type { Track } from "./types";

/**
 * 内置精选赛道库(B 线起号用)。
 * AI 按个人档案在此库上做推荐,也允许给出库外赛道(TrackRecommendation.trackId 为空)。
 * 数据为经验值,随复盘与运营认知持续修订。
 */
export const TRACKS: Track[] = [
  { id: "career", name: "职场成长", audience: "初入职场 1~8 年的上班族", contentForms: "经验帖、避坑清单、模板分享", competition: "high", monetization: "知识付费、简历/咨询服务、广告", coldStartDifficulty: 3, notes: "同质化重,需绑定具体行业或岗位才有差异化" },
  { id: "ai-tools", name: "AI 工具测评", audience: "想用 AI 提效的白领与学生", contentForms: "工具测评、教程、工作流分享", competition: "high", monetization: "广告、课程、工具分销", coldStartDifficulty: 2, notes: "热点驱动,更新快;适合技术背景创作者" },
  { id: "coding", name: "编程与开发", audience: "转行者、在校生、初级开发者", contentForms: "教程、项目实战、踩坑记录", competition: "medium", monetization: "课程、私教、接单", coldStartDifficulty: 3 },
  { id: "side-hustle", name: "副业探索", audience: "想搞副业的上班族", contentForms: "亲测记录、复盘、避坑", competition: "high", monetization: "社群、课程", coldStartDifficulty: 3, notes: "平台对'赚钱'类内容审核严,须以真实记录切入" },
  { id: "productivity", name: "效率与自我管理", audience: "学生、知识工作者", contentForms: "方法论、工具流、模板", competition: "medium", monetization: "模板付费、广告、课程", coldStartDifficulty: 2 },
  { id: "food-explore", name: "美食探店", audience: "本地年轻消费者", contentForms: "探店笔记、榜单、视频", competition: "high", monetization: "商单探店、本地生活分佣", coldStartDifficulty: 2, notes: "强地域属性,起量快但客单低" },
  { id: "home-cooking", name: "家常菜谱", audience: "自己做饭的年轻人与家庭", contentForms: "菜谱图文、过程视频", competition: "high", monetization: "广告、厨具带货", coldStartDifficulty: 2 },
  { id: "fitness", name: "健身减脂", audience: "想变瘦变强的都市人群", contentForms: "跟练、食谱、打卡记录", competition: "high", monetization: "私教、课程、装备带货", coldStartDifficulty: 3, notes: "真人出镜与身材变化记录是硬通货" },
  { id: "outfit", name: "穿搭", audience: "18~35 岁女性为主", contentForms: "OOTD、单品合集、身材适配", competition: "high", monetization: "好物带货、商单", coldStartDifficulty: 3 },
  { id: "skincare", name: "美妆护肤", audience: "18~35 岁女性", contentForms: "测评、成分分析、教程", competition: "high", monetization: "商单、带货", coldStartDifficulty: 4, notes: "头部密集、广告监管严,新号难度大" },
  { id: "parenting", name: "母婴育儿", audience: "孕期与 0~6 岁孩子的家长", contentForms: "经验分享、好物、成长记录", competition: "medium", monetization: "带货、社群", coldStartDifficulty: 2, notes: "信任驱动,真实记录类容易起" },
  { id: "pets", name: "宠物", audience: "养宠与云养宠人群", contentForms: "日常记录、养护知识", competition: "medium", monetization: "宠物用品带货、商单", coldStartDifficulty: 1, notes: "内容门槛低,变现天花板中等" },
  { id: "home-organize", name: "家居收纳", audience: "租房青年与新家庭", contentForms: "改造前后对比、清单、教程", competition: "medium", monetization: "好物带货、商单", coldStartDifficulty: 2 },
  { id: "travel", name: "旅行攻略", audience: "假期出行人群", contentForms: "攻略、避坑、行程模板", competition: "high", monetization: "商单、本地生活", coldStartDifficulty: 3, notes: "季节性强,需持续产出地点内容" },
  { id: "reading", name: "读书博主", audience: "想读书没时间的人", contentForms: "书单、拆书、金句卡片", competition: "high", monetization: "图书带货、课程", coldStartDifficulty: 2, notes: "供给严重过剩,须绑定垂直领域(如职场书/心理书)" },
  { id: "english", name: "英语学习", audience: "考试与职场英语人群", contentForms: "干货卡片、跟读、方法论", competition: "high", monetization: "课程、资料付费", coldStartDifficulty: 3 },
  { id: "psychology", name: "心理与情感", audience: "20~40 岁都市人群", contentForms: "科普、案例解读、自助方法", competition: "medium", monetization: "咨询引流、课程", coldStartDifficulty: 3, notes: "需注意资质边界,咨询转化须合规" },
  { id: "finance", name: "个人理财", audience: "有储蓄焦虑的年轻人", contentForms: "记账、攻略、认知科普", competition: "medium", monetization: "课程、社群(强监管)", coldStartDifficulty: 4, notes: "金融类内容平台审核最严,不可荐股荐基" },
  { id: "digital", name: "数码测评", audience: "购机决策人群", contentForms: "测评、对比、选购指南", competition: "high", monetization: "带货返佣、商单", coldStartDifficulty: 3 },
  { id: "handcraft", name: "手工 DIY", audience: "手作爱好者、礼物场景", contentForms: "过程视频、成品展示、教程", competition: "low", monetization: "成品出售、材料包", coldStartDifficulty: 2 },
  { id: "local-life", name: "本地生活服务", audience: "同城消费人群", contentForms: "同城资讯、探店、攻略", competition: "medium", monetization: "本地商单、团购分佣", coldStartDifficulty: 2, notes: "小城市竞争小,是普通人友好赛道" },
  { id: "study-abroad", name: "留学申请", audience: "留学意向学生与家长", contentForms: "案例复盘、时间线、避坑", competition: "medium", monetization: "咨询服务、文书服务", coldStartDifficulty: 3, notes: "客单价高,适合有从业经验者" },
];

export function findTrack(id: string): Track | undefined {
  return TRACKS.find((t) => t.id === id);
}
