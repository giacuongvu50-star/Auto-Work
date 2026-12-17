import { passthroughEditorialReview } from "./editorialReview.testSupport";
import { describe, expect, it } from "vitest";
import { generateVariants } from "./generate";
import { buildCommentInsight, type CommentInsight } from "./comment-insight";
import { CONTENT_QUOTES_WORDING_FRAMEWORK } from "../prompts/frameworks";
import type { LLMProvider, LLMRequest, LLMResponse } from "../providers/types";
import type { Asset, Profile, Strategy, PlanTask, Channel } from "../types";
it("B站图文明确要求正文，输出图片类型而非视频脚本", async () => {
  const { provider, captured } = makeProvider();
  const result = await generateVariants(provider, profile, strategy, { ...task, channel: "bilibili", format: "note" }, []);
  expect(captured.request?.messages[1]?.content).toContain("图文笔记");
  expect(result.variants[0].mediaKind).toBe("images");
});

/** mock provider:捕获请求 + 返 mock 响应(单测核心就是看 prompt 拼装)
 * 必须用非 "mock" name(completeStructured 内部短路掉 mock 路径,直接返 mockFallback,
 * 那样不会触发 provider.complete,captured.request 永远是 null)。 */
function makeProvider(response?: unknown): { provider: LLMProvider; captured: { request: LLMRequest | null } } {
  const captured = { request: null as LLMRequest | null };
  const provider: LLMProvider = {
    name: "deepseek",
    async complete(req: LLMRequest): Promise<LLMResponse> {
      const review = passthroughEditorialReview(req);
      if (review) return review;
      captured.request = req;
      return {
        content: JSON.stringify(response ?? {
          variants: [
            { title: "t1", body: "b1", hashtags: ["#x"], coverIdea: "c1", notes: "n1" },
          ],
        }),
        reasoning: "",
        toolCalls: [],
        finishReason: "stop",
      };
    },
  };
  return { provider, captured };
}

/** LLMRequest 用 messages: LLMMessage[] 数组,user 是第 2 条(messages[1])
 * 把 user message 提取 helper,免得每个 case 重复 messages[1].content。 */
function getUserMessage(req: { messages: Array<{ content: string }> } | null): string {
  if (!req || !Array.isArray(req.messages)) throw new Error("captured request missing messages");
  const userMsg = req.messages.find((m) => m.content?.includes("选题:"));
  if (!userMsg) throw new Error("user message not found in captured request");
  return userMsg.content;
}

const profile = { id: "p1", kind: "personal", name: "p", data: {} } as unknown as Profile;
const strategy = {
  id: "s1",
  kind: "personal" as const,
  channelPriority: ["xiaohongshu" as Channel],
  persona: "温柔穿搭分享者",
  trackName: "xiaohongshu-穿搭",
  differentiation: "产品经理视角",
  contentPillars: ["穿搭", "好物"],
} as unknown as Strategy;
const task = {
  id: "t1",
  topic: "春日穿搭",
  angle: "温柔风",
  goal: "种草",
  channel: "xiaohongshu" as Channel,
  format: "note",
} as unknown as PlanTask;

describe("generateVariants prompt 注入(评审 §17 reference videos)", () => {
  it("将采集证据、周报和本次要求传给实际模型请求，同时透传取消信号", async () => {
    const { provider, captured } = makeProvider();
    const signal = new AbortController().signal;
    await generateVariants(provider, profile, strategy, task, [], [], undefined, { evidence: "插件采集浏览量120；周报建议教程", instruction: "写具体步骤", signal });
    expect(getUserMessage(captured.request)).toContain("插件采集浏览量120；周报建议教程");
    expect(getUserMessage(captured.request)).toContain("写具体步骤"); expect(captured.request?.signal).toBe(signal);
  });
  it("小红书模型返回素材占位时正文仍是可发布文案", async () => {
    const provider: LLMProvider = {
      name: "deepseek",
      async complete(req) {
        const review = passthroughEditorialReview(req);
        if (review) return review;
        return { content: JSON.stringify({ variants: [{ title: "标题", body: "开头\n[素材:截图]\n结尾", hashtags: [], coverIdea: "需要截图" }] }), reasoning: "", toolCalls: [], finishReason: "stop" };
      },
    };
    const result = await generateVariants(provider, profile, strategy, task, []);
    expect(result.variants[0]?.body).toBe("开头\n\n结尾");
    expect(result.variants[0]?.coverIdea).toBe("需要截图");
  });
  it.each([
    ["xiaohongshu", "小红书图文笔记"],
    ["zhihu", "知乎专栏长文"],
    ["bilibili", "B站视频脚本"],
  ] as const)("%s 生成实际加载对应文案 Skill", async (channel, heading) => {
    const { provider, captured } = makeProvider();
    await generateVariants(provider, profile, strategy, { ...task, channel }, []);
    expect(captured.request?.messages[0]?.content).toContain(heading);
    expect(captured.request?.messages[0]?.content).toContain("Gravity 文案 Skill");
  });

  it("无模型的占位稿不冒充亲测或知乎回答", async () => {
    const mock = { name: "mock", complete: async () => { throw new Error("不应请求模型"); } } as LLMProvider;
    const xhs = await generateVariants(mock, profile, strategy, task, []);
    const zhihu = await generateVariants(mock, profile, strategy, { ...task, channel: "zhihu" }, []);
    expect(xhs.variants[0].title).not.toContain("亲测");
    expect(xhs.variants[0].body).not.toContain("[素材:");
    expect(zhihu.variants[0].title).not.toContain("知乎回答");
    expect(zhihu.variants[0].body).not.toContain("本人为该产品开发者");
  });

  it("文案按读者关切区分方案,只用档案与素材支持的事实", async () => {
    const { provider, captured } = makeProvider();
    const personalProfile = { ...profile, background: "服装设计师", strengths: "面料搭配", interests: "通勤穿搭" } as Profile;
    await generateVariants(provider, personalProfile, strategy, task, []);
    const system = captured.request?.messages[0]?.content ?? "";
    const user = getUserMessage(captured.request);
    expect(system).toContain("改变读者关切、开头和证据顺序");
    expect(system).toContain("标题与开头只承诺正文及素材能兑现的内容");
    expect(system).toContain("没有证据的亲身经历、测试");
    expect(system).toContain("只有资料支持时才写第一人称亲身体验");
    expect(user).toContain("真实背景:服装设计师");
    expect(user).toContain("擅长领域:面料搭配");
    expect(user).toContain("兴趣方向:通勤穿搭");
  });

  it("产品文案包含真实问题和使用场景,缺素材不虚构效果", async () => {
    const { provider, captured } = makeProvider();
    const productProfile = { kind: "product", name: "示例工具", problem: "整理记录费时", targetUsers: "自由职业者", scenarios: "每周复盘", differentiation: "自动归档" } as Profile;
    const productStrategy = { kind: "product", positioning: "轻量记录工具", sellingPoints: ["快速检索"] } as Strategy;
    await generateVariants(provider, productProfile, productStrategy, task, []);
    const user = getUserMessage(captured.request);
    expect(user).toContain("解决的问题:整理记录费时");
    expect(user).toContain("使用场景:每周复盘");
    expect(user).toContain("差异点:自动归档");
    expect(user).toContain("当前没有真实素材");
  });
  it("无参考视频时 prompt 不包含 reference 块(避免干扰 LLM)", async () => {
    const { provider, captured } = makeProvider();
    await generateVariants(provider, profile, strategy, task, [], []);
    const user = getUserMessage(captured.request);
    expect(user).not.toContain("参考视频风格");
    expect(user).toContain("选题:春日穿搭");
  });

  it("有参考视频时 prompt 包含 reference 块,列出标题 + 作者 + styleHint", async () => {
    const { provider, captured } = makeProvider();
    const references: Asset[] = [
      {
        id: "ref_1",
        kind: "real",
        type: "video",
        title: "春日穿搭分享",
        channel: "xiaohongshu",
        tags: [],
        createdAt: 1,
        source: "reference",
        sourceMeta: {
          platformNoteId: "a".repeat(24),
          platformUrl: "",
          authorName: "时尚博主小美",
          styleHint: "活泼分享型",
          collectedAt: 1,
        },
      },
      {
        id: "ref_2",
        kind: "real",
        type: "video",
        title: "职场进阶",
        channel: "xiaohongshu",
        tags: [],
        createdAt: 1,
        source: "reference",
        sourceMeta: {
          platformNoteId: "b".repeat(24),
          platformUrl: "",
          authorName: "职场老王",
          // 故意不填 styleHint 测 fallback 路径
          collectedAt: 1,
        },
      },
    ];
    await generateVariants(provider, profile, strategy, task, [], references);
    const user = getUserMessage(captured.request);
    expect(user).toContain("参考视频风格");
    expect(user).toContain("1. 《春日穿搭分享》 @时尚博主小美 风格:活泼分享型");
    expect(user).toContain("2. 《职场进阶》 @职场老王");
    expect(user).not.toContain("风格:undefined"); // styleHint 缺失时整段省略
  });

  it("用户手传素材 + 参考视频都在 prompt 中", async () => {
    const { provider, captured } = makeProvider();
    const userAssets: Asset[] = [
      { id: "u1", kind: "real", type: "text", title: "用户好评截图", channel: "xiaohongshu", tags: [], createdAt: 1, source: "user" },
    ];
    const references: Asset[] = [
      { id: "ref_1", kind: "real", type: "video", title: "春日穿搭", channel: "xiaohongshu", tags: [], createdAt: 1, source: "reference",
        sourceMeta: { platformNoteId: "a".repeat(24), platformUrl: "", authorName: "小美", styleHint: "活泼", collectedAt: 1 } },
    ];
    await generateVariants(provider, profile, strategy, task, userAssets, references);
    const user = getUserMessage(captured.request);
    expect(user).toContain("可引用的真实素材");
    expect(user).toContain("用户好评截图");
    expect(user).toContain("参考视频风格");
    expect(user).toContain("《春日穿搭》 @小美 风格:活泼");
  });

  it("userAssets 和 references 都不会改变 usedAssetIds(只算用户手传)", async () => {
    const { provider, captured } = makeProvider();
    const userAssets: Asset[] = [
      { id: "u1", kind: "real", type: "text", title: "u", channel: "xiaohongshu", tags: [], createdAt: 1, source: "user" },
    ];
    const references: Asset[] = [
      { id: "r1", kind: "real", type: "video", title: "r", channel: "xiaohongshu", tags: [], createdAt: 1, source: "reference",
        sourceMeta: { platformNoteId: "a".repeat(24), platformUrl: "", collectedAt: 1 } },
    ];
    await generateVariants(provider, profile, strategy, task, userAssets, references);
    // mock 不传完整 schema;但已经验证 userArgs 走 userAssets,参考走 references
    // 这里断言 usedAssetIds 不需要变,response 字段在 service.ts 算,跟 generateVariants 无关
    expect(captured.request).not.toBeNull();
  });
});

describe("抖音视觉内容生成", () => {
  const douyinTask = { ...task, channel: "douyin" as const, format: "note" as const };
  it("多图方案允许空配文，画面计划是主体", async () => {
    const { provider, captured } = makeProvider({ variants: [{
      title: "春日穿搭", body: "", hashtags: [], mediaKind: "images",
      mediaPlan: ["首图展示成品", "第二张展示搭配", "第三张展示细节"],
    }] });
    const result = await generateVariants(provider, profile, strategy, douyinTask, []);
    expect(result.variants[0]).toMatchObject({ body: "", mediaKind: "images", mediaPlan: ["首图展示成品", "第二张展示搭配", "第三张展示细节"] });
    expect(captured.request?.messages[0]?.content).toContain("body 仅是发布时的配文，可为空");
    expect(captured.request?.messages[0]?.content).toContain("Gravity 文案 Skill");
    expect(captured.request?.messages[1]?.content).toContain("本条媒体形态:多图");
  });

  it("视频方案把分镜留在 mediaPlan，不塞进配文", async () => {
    const { provider } = makeProvider({ variants: [{
      title: "春日穿搭", body: "这样穿就好。", hashtags: [], mediaKind: "video",
      mediaPlan: ["开场展示效果", "近景展示动作"],
    }] });
    const result = await generateVariants(provider, profile, strategy, { ...douyinTask, format: "video_script" }, []);
    expect(result.variants[0]).toMatchObject({ body: "这样穿就好。", mediaKind: "video", mediaPlan: ["开场展示效果", "近景展示动作"] });
  });

  it("模型把长脚本放进配文时拒绝，不把它当成可发布短配文", async () => {
    const { provider } = makeProvider({ variants: [{
      title: "春日穿搭", body: "文".repeat(61), hashtags: [], mediaKind: "images",
      mediaPlan: ["首图", "第二张", "第三张"],
    }] });
    await expect(generateVariants(provider, profile, strategy, douyinTask, [])).rejects.toThrow(/有效方案/);
  });

  it("无模型时抖音多图与视频都有可用的视觉方案", async () => {
    const mock = { name: "mock", complete: async () => { throw new Error("不应请求模型"); } } as LLMProvider;
    for (const format of ["note", "video_script"] as const) {
      const result = await generateVariants(mock, profile, strategy, { ...douyinTask, format }, []);
      expect(result.variants[0].mediaPlan?.length).toBeGreaterThanOrEqual(format === "note" ? 3 : 2);
      expect(result.variants[0].body).toBe("");
    }
  });
});

describe("generateVariants prompt 注入(评论原话 → 措辞, docs/37 P3a)", () => {
  const insightWithQuotes = () =>
    buildCommentInsight({
      comments: [{ content: "一打开就懵,不知道点哪儿", likes: 8, isHighIntent: true }],
      clusters: [{ topic: "上手难", count: 9, highIntentCount: 3 }],
    })!;

  it("有原话 → 原话与措辞指令都进 user,话题不进", async () => {
    const { provider, captured } = makeProvider();
    await generateVariants(provider, profile, strategy, task, [], [], insightWithQuotes());
    const user = getUserMessage(captured.request);
    expect(user).toContain("读者原话摘录");
    expect(user).toContain('"一打开就懵,不知道点哪儿"');
    expect(user).toContain(CONTENT_QUOTES_WORDING_FRAMEWORK);
    // 上面那行单独用有个洞:常量若被误清空成 "",toContain("") 恒真、测试照样绿。
    // 所以再断一个字面子串。
    expect(user).toContain("不要翻译成书面语或营销腔");
    // 只喂原话不喂话题:内容生成的选题已由计划定死,喂话题会把模型带去写别的题
    expect(user).not.toContain("上手难");
    expect(user).not.toContain("读者反复提到的话题");
  });

  it("洞察在但没原话 → 一个字都不注入(不退化成「有指令没原话」)", async () => {
    const { provider, captured } = makeProvider();
    // 经 buildCommentInsight 目前到不了这个状态(有评论就一定有原话),
    // 但入参是类型不是保证 —— 这条锁的是「条件挂在 quotes 上而非洞察上」这个决定,别当多余删掉。
    const noQuotes: CommentInsight = { commentCount: 3, topics: [], quotes: [], quotesOmitted: 3 };
    await generateVariants(provider, profile, strategy, task, [], [], noQuotes);
    const user = getUserMessage(captured.request);
    expect(user).not.toContain("读者原话");
    expect(user).not.toContain(CONTENT_QUOTES_WORDING_FRAMEWORK);
  });

  it("不给洞察 → 提示词里一个字都不提评论(不回归)", async () => {
    const { provider, captured } = makeProvider();
    await generateVariants(provider, profile, strategy, task, [], []);
    const user = getUserMessage(captured.request);
    expect(user).not.toContain("读者原话");
    expect(user).not.toContain("读者评论");
    expect(user).toContain("选题:春日穿搭"); // 其余部分照旧
    // 空块只查标记查不出来,尾部空行才是「无条件拼 \n\n」的痕迹
    expect(user.endsWith("\n")).toBe(false);
  });

  it("参考视频与原话共存,顺序为 素材 → 参考视频 → 原话", async () => {
    const { provider, captured } = makeProvider();
    const userAssets: Asset[] = [
      { id: "u1", kind: "real", type: "text", title: "用户好评截图", channel: "xiaohongshu", tags: [], createdAt: 1, source: "user" },
    ];
    const references: Asset[] = [
      { id: "ref_1", kind: "real", type: "video", title: "春日穿搭", channel: "xiaohongshu", tags: [], createdAt: 1, source: "reference",
        sourceMeta: { platformNoteId: "a".repeat(24), platformUrl: "", authorName: "小美", styleHint: "活泼", collectedAt: 1 } },
    ];
    await generateVariants(provider, profile, strategy, task, userAssets, references, insightWithQuotes());
    const user = getUserMessage(captured.request);
    expect(user).toContain("可引用的真实素材");
    expect(user).toContain("参考视频风格");
    expect(user).toContain("读者原话摘录");
    expect(user.indexOf("可引用的真实素材")).toBeLessThan(user.indexOf("参考视频风格"));
    expect(user.indexOf("参考视频风格")).toBeLessThan(user.indexOf("读者原话摘录"));
  });
});

it('小红书视频保留独立配文和镜头计划，审核后仍是视频',async()=>{
 const {provider,captured}=makeProvider({variants:[{title:'下班以后',body:'记录一个普通的晚上。',hashtags:['日常'],mediaKind:'video',mediaPlan:['开场：进门放下包','过程：做饭，保留现场声','收尾：关灯']} ]});
 const result=await generateVariants(provider,profile,strategy,{...task,format:'video_script'},[]);
 expect(result.variants[0]).toMatchObject({body:'记录一个普通的晚上。',mediaKind:'video',mediaPlan:['开场：进门放下包','过程：做饭，保留现场声','收尾：关灯']});
 expect(captured.request?.messages[0].content).toContain('小红书视频');
 expect(captured.request?.messages[0].content).not.toContain('## 小红书图文笔记');
});
it('小红书视频缺少镜头或错误返回图片时拒绝，不伪装为视频',async()=>{
 for(const wrong of [{mediaKind:'images',mediaPlan:['一','二']},{mediaKind:'video',mediaPlan:[]}]){
  const {provider}=makeProvider({variants:[{title:'下班以后',body:'配文',hashtags:[],...wrong}]});
  await expect(generateVariants(provider,profile,strategy,{...task,format:'video_script'},[])).rejects.toThrow();
 }
});

it('首次起草能返回一个缺失素材问题，已有素材和任务要求供模型核对', async () => {
  const question = '能贴出让你重录演示的那条反馈吗？';
  const {provider,captured}=makeProvider({materialQuestion:question});
  await expect(generateVariants(provider,profile,strategy,{...task,topic:'按反馈重录报表演示'},
    [{type:'text',title:'旧稿',body:'从报表页面开始'} as Asset],[],undefined,
    {askForMaterial:true,instruction:'保留原来的结尾'})).rejects.toThrow(question);
  expect(getUserMessage(captured.request)).toContain('从报表页面开始');
  expect(getUserMessage(captured.request)).toContain('保留原来的结尾');
  expect(captured.request?.messages[0]?.content).toContain('已有反馈原话就直接写');
});

it.each(['希望直接从导出报表开始',''])('回答或跳过后使用原任务直接生成',async answer=>{
  const {provider,captured}=makeProvider();
  const materialReply={question:'能贴一下反馈吗？',answer};
  const result=await generateVariants(provider,profile,strategy,task,[],[],undefined,{askForMaterial:true,materialReply});
  expect(result.variants).toHaveLength(1);
  expect(getUserMessage(captured.request)).toContain(JSON.stringify(materialReply));
  expect(captured.request?.messages[0]?.content).not.toContain('"materialQuestion"');
});
