import { describe, expect, it, vi } from "vitest";
import type { GeneratedContent, PlanTask, Profile } from "@gravity/core";
import { generatePromptForTask, taskPromptSource, resolvePromptVariant } from "./planGeneratePrompt";

/**
 * `plan:generate-prompt` 纯函数门禁测试。
 *
 * 覆盖两类事情:
 *   1. 正常路径:模板兜底 / 模型改写 / 模板选择 / 错误不抛;
 *   2. 2026-09-21 的三处修正 ——
 *      a) **走 llmProvider 统一入口**(不再自己拼 provider);
 *      b) 空正文不再被当成「生成成功」而不吭声(实机:界面只有一句「请重试」);
 *      c) 模型给不出正文时**用模板兜底**并说明原因 —— 实机反馈里那是**确定性**失败
 *         (每次都 finish_reason=length),让用户重试等于让他白试。
 *
 * 纯函数 + 依赖注入,不需要 mock electron / ipcMain / secrets / repo。
 */

/** 只在这条测试里用来验「默认走统一入口」;其余用例靠 deps 注入,不碰这个 mock */
const currentProviderMock = vi.fn();
const hasRealProviderMock = vi.fn(() => true);
vi.mock("../../llmProvider", () => ({
  currentProvider: () => currentProviderMock(),
  hasRealProvider: () => hasRealProviderMock(),
}));

function makeTask(overrides: Partial<PlanTask> = {}): PlanTask {
  return {
    id: "t1",
    planId: "p1",
    date: "2026-09-04",
    channel: "xiaohongshu",
    topic: "秋季新品上市",
    angle: "用户痛点切入",
    format: "note",
    goal: "种草转化",
    status: "todo",
    ...overrides,
  };
}

function makeProfile(): Profile {
  return {
    kind: "product",
    id: "pr1",
    name: "重力 Gravity",
    problem: "用户痛点",
    targetUsers: "个人开发者",
    scenarios: "工作流",
    differentiation: "AI 辅助",
    pricing: "免费",
    createdAt: 0,
    updatedAt: 0,
  } as Profile;
}

/** 注入用的假 provider;`reply` 就是 complete() 的返回值 */
function makeProvider(reply: Record<string, unknown>) {
  const complete = vi.fn().mockResolvedValue({ toolCalls: [], finishReason: "stop", ...reply });
  return { provider: { name: "fake", complete }, complete };
}

describe("generatePromptForTask", () => {
  it("把界面所选画风、视频时长和实际画幅交给模型", async () => {
    const image = makeProvider({ content: "图片 prompt" });
    await generatePromptForTask({ task: makeTask(), profile: makeProfile(), kind: "image", imageStyle: "漫画", provider: image.provider, hasRealProvider: () => true });
    expect(image.complete.mock.calls[0][0].messages[1].content).toContain("已选图片画风:漫画");

    const video = makeProvider({ content: "视频 prompt" });
    await generatePromptForTask({ task: makeTask({ channel: "douyin" }), profile: makeProfile(), kind: "video", videoDurationSec: 6, videoModelId: "MiniMax-Hailuo-2.3", provider: video.provider, hasRealProvider: () => true });
    expect(video.complete.mock.calls[0][0].messages[1].content).toContain("抖音 横屏构图");
    expect(video.complete.mock.calls[0][0].messages[1].content).toContain("生成器时长:6 秒");
  });
  it("抖音图片和视频 prompt 按视觉内容选各自的说明", async () => {
    for (const kind of ["image", "video"] as const) {
      const { provider, complete } = makeProvider({ content: "画面" });
      await generatePromptForTask({ task: makeTask({ channel: "douyin" }), profile: makeProfile(), kind, provider, hasRealProvider: () => true });
      const messages = complete.mock.calls[0][0].messages as Array<{ content: string }>;
      expect(messages[0].content).toContain(kind === "image" ? "9:16 竖版" : "按任务资料给出的画幅");
      expect(messages[1].content).toContain(kind === "image" ? "抖音多图中的一张画面" : "抖音 9:16 竖屏短视频");
    }
  });

  it("没有真实 provider → 模板拼接,不调模型、不烧 token", async () => {
    const { provider, complete } = makeProvider({ content: "SHOULD_NOT_USE" });
    const res = await generatePromptForTask({
      task: makeTask(),
      profile: makeProfile(),
      kind: "image",
      provider,
      hasRealProvider: () => false,
    });

    expect(res.ok).toBe(true);
    expect(res.prompt).toContain("秋季新品上市");
    expect(res.prompt).toContain("秋季新品上市");
    expect(res.usedTemplate).toBe(true);
    expect(res.notice).toContain("未配置模型服务");
    expect(complete).not.toHaveBeenCalled();
  });

  it("有真实 provider → 用模型输出(trim),tier 固定 flash", async () => {
    const { provider, complete } = makeProvider({ content: "  LLM 输出  \n" });
    const res = await generatePromptForTask({
      task: makeTask(),
      profile: makeProfile(),
      kind: "image",
      provider,
      hasRealProvider: () => true,
    });

    expect(res.ok).toBe(true);
    expect(res.prompt).toBe("LLM 输出");
    // tier=flash 是高频小任务的选择(回归门禁,防止误改成 pro)
    expect(complete.mock.calls[0][0].tier).toBe("flash");
    // 图片首次请求预留推理与正文预算，视频保留原预算。
    expect(complete.mock.calls[0][0].maxTokens).toBe(4000);
  });

  describe("空正文 → 模板兜底(实机反馈:模型只思考不吐正文,重试也是白试)", () => {
    // 关键:这是**确定性**失败(每次都截断),让用户「请重试」等于让他白试。
    // 所以改为给一个真能用的模板 prompt + 如实说明来源,而不是一条死路。
    it("模型返空 content → 用模板兜底,ok:true + usedTemplate", async () => {
      const { provider } = makeProvider({ content: "   ", finishReason: "stop" });
      const res = await generatePromptForTask({
        task: makeTask(),
        profile: makeProfile(),
        kind: "image",
        provider,
        hasRealProvider: () => true,
      });

      expect(res.ok).toBe(true);
      expect(res.usedTemplate).toBe(true);
      expect(res.prompt).toContain("秋季新品上市"); // 模板内容,可直接改
      expect(res.notice).toContain("备用方案");
      expect(res.notice).not.toContain("finish_reason");
    });

    it("finish_reason=length → **加码重试一次**;仍为空才兜底,说明里讲清已经试过", async () => {
      const { provider, complete } = makeProvider({ content: "", finishReason: "length" });
      const res = await generatePromptForTask({
        task: makeTask(),
        profile: makeProfile(),
        kind: "video",
        provider,
        hasRealProvider: () => true,
      });

      // 两次调用:第二次预算更大
      expect(complete).toHaveBeenCalledTimes(2);
      expect(complete.mock.calls[0][0].maxTokens).toBe(2000);
      expect(complete.mock.calls[1][0].maxTokens).toBe(6000);

      expect(res.ok).toBe(true);
      expect(res.usedTemplate).toBe(true);
      expect(res.notice).toContain("max_tokens 截断");
      // 已经替用户试过了,就别让他自己再点一次
      expect(res.notice).toContain("重试过一次");
    });

    it("第一次被截断、重试拿到正文 → 用**模型的**那一段,不降级到模板", async () => {
      const complete = vi
        .fn()
        .mockResolvedValueOnce({ content: "", finishReason: "length", toolCalls: [] })
        .mockResolvedValueOnce({ content: "重试后写出来的 prompt", finishReason: "stop", toolCalls: [] });
      const res = await generatePromptForTask({
        task: makeTask(),
        profile: makeProfile(),
        kind: "video",
        provider: { name: "fake", complete },
        hasRealProvider: () => true,
      });

      expect(res.prompt).toBe("重试后写出来的 prompt");
      expect(res.usedTemplate).toBeUndefined();
      expect(res.notice).toBeUndefined();
    });

    it("finish_reason=stop 的空正文 → **不重试**(那是模型自己的选择,再问也是白问)", async () => {
      const { provider, complete } = makeProvider({ content: "", finishReason: "stop" });
      await generatePromptForTask({
        task: makeTask(),
        profile: makeProfile(),
        kind: "image",
        provider,
        hasRealProvider: () => true,
      });

      expect(complete).toHaveBeenCalledTimes(1);
    });

    it("只产出了推理、没有正文 → 用户提示说明备用方案，诊断保留在日志", async () => {
      const { provider } = makeProvider({ content: "", finishReason: "stop", reasoning: "想了很久…" });
      const res = await generatePromptForTask({
        task: makeTask(),
        profile: makeProfile(),
        kind: "image",
        provider,
        hasRealProvider: () => true,
      });

      expect(res.ok).toBe(true);
      expect(res.notice).toContain("备用方案");
      expect(res.notice).not.toContain("推理内容");
    });
  });

  it("模型调用抛错 → 返 { ok: false, error },不抛到 caller", async () => {
    const provider = { name: "fake", complete: vi.fn().mockRejectedValue(new Error("API 限流")) };
    const res = await generatePromptForTask({
      task: makeTask(),
      profile: makeProfile(),
      kind: "image",
      provider,
      hasRealProvider: () => true,
    });

    expect(res.ok).toBe(false);
    expect(res.error).toBe("API 限流");
    expect(res.prompt).toBeUndefined();
  });

  it("抛非 Error 实例 → 仍兜底为字符串", async () => {
    const provider = { name: "fake", complete: vi.fn().mockRejectedValue("string error") };
    const res = await generatePromptForTask({
      task: makeTask(),
      profile: makeProfile(),
      kind: "image",
      provider,
      hasRealProvider: () => true,
    });

    expect(res.ok).toBe(false);
    expect(res.error).toBe("string error");
  });

  it("kind=video → user message 走 videoPromptTemplate(system 也换),不走 image", async () => {
    const { provider, complete } = makeProvider({ content: "视频 prompt 输出" });
    const res = await generatePromptForTask({
      task: makeTask({ topic: "开箱视频" }),
      profile: makeProfile(),
      kind: "video",
      provider,
      hasRealProvider: () => true,
    });

    expect(res.ok).toBe(true);
    expect(res.prompt).toBe("视频 prompt 输出");
    const req = complete.mock.calls[0][0];
    const userMsg = req.messages.find((m: { role: string }) => m.role === "user");
    expect(userMsg.content).toContain("开箱视频");
    expect(userMsg.content).toContain("16:9 横屏短视频");
    const sysMsg = req.messages.find((m: { role: string }) => m.role === "system");
    expect(sysMsg.content).toContain("按任务资料给出的画幅");
  });

  it("默认走 llmProvider 的统一入口(不再自己拼 createLLMProvider)", async () => {
    // 2026-09-21 修:此前这里自己 `createLLMProvider("deepseek", {getApiKey})`,是那次
    // 「provider 收成一个入口」漏掉的最后一个调用点 —— 已登录用户因此永远走模板兜底
    // (或反过来绕过平台计量烧自己的 Key)。这条用例钉住「默认必须问统一入口」。
    const { provider } = makeProvider({ content: "来自统一入口" });
    currentProviderMock.mockReturnValue(provider);
    hasRealProviderMock.mockReturnValue(true);

    const res = await generatePromptForTask({ task: makeTask(), profile: makeProfile(), kind: "image" });

    expect(currentProviderMock).toHaveBeenCalled();
    expect(res.ok).toBe(true);
    expect(res.prompt).toBe("来自统一入口");
  });
});

it("视频提示词使用当前选择的脚本方案，模板回退也保留该脚本", async () => {
  const sourceText = "【镜头】演示一次部署与回滚。";
  const { provider, complete } = makeProvider({ content: "视频提示词" });
  const deps = { task: makeTask({ channel: "bilibili", format: "video_script" }), profile: makeProfile(), kind: "video" as const, sourceText };
  await generatePromptForTask({ ...deps, provider, hasRealProvider: () => true });
  expect(complete.mock.calls[0][0].messages[1].content).toContain(sourceText);
  const fallback = await generatePromptForTask({ ...deps, hasRealProvider: () => false });
  expect(fallback.prompt).toContain(sourceText);
});

it("图片提示词以小程序费用选题和已有文案为依据，不默认办公照片", async () => {
  const { provider, complete } = makeProvider({ content: "概念插画：三组手机轮廓分别对应逐步增加的功能模块和成本筹码，无文字数字。" });
  const sourceText = "小程序价格取决于功能范围、支付集成和后期维护。不能只问多少钱，要先明确需求。";
  const res = await generatePromptForTask({task:makeTask({topic:"做一个小程序到底多少钱"}),profile:makeProfile(),kind:"image",sourceText,provider,hasRealProvider:()=>true});
  const messages = complete.mock.calls[0][0].messages;
  expect(messages[1].content).toContain(sourceText);
  expect(messages[1].content).toContain("<已有文案>");
  expect(messages[1].content).not.toContain("默认写实画面");
  expect(messages[0].content).toContain("只有正文确实讨论小程序开发费用时");
  expect(messages[0].content).toContain("价格、身份、案例和产品功能不得虚构");
  expect(res.prompt).toContain("功能模块");
});


it("未指定方案时读取任务当前文案，指定方案时读取该方案",async()=>{
 const task=makeTask({contentId:"current"});
 const content={id:"current",taskId:task.id,channel:task.channel,variants:[{id:"v1",title:"标题一",body:"正文一",mediaPlan:["画面一"]},{id:"v2",title:"标题二",body:"正文二"}]} as GeneratedContent;
 const read=vi.fn(async()=>content);
 expect(await taskPromptSource(task,undefined,read)).toBe("标题一\n正文一\n画面一");
 expect(read).toHaveBeenCalledWith("current");
 expect(await taskPromptSource(task,"v2",read)).toBe("标题二\n正文二");
 await expect(taskPromptSource(task,"missing",read)).rejects.toThrow("内容方案已变更");
 await expect(taskPromptSource(task,undefined,async()=>({...content,taskId:"other"}))).rejects.toThrow("归属不一致");
 await expect(taskPromptSource(task,undefined,async()=>({...content,channel:"zhihu"}))).rejects.toThrow("归属不一致");
});
it("没有已有文案的任务仍能按任务简报创作，失效的指定方案会报错",async()=>{
 expect(await taskPromptSource(makeTask(),undefined,vi.fn())).toBeUndefined();
 await expect(taskPromptSource(makeTask(),"v1",vi.fn())).rejects.toThrow("内容方案已变更");
});

it("多图按同一任务分别规划封面、因素与总结，返回独立可编辑描述",async()=>{
 const pages=Array.from({length:3},(_,index)=>({title:`第 ${index+1} 张`,prompt:`软件功能模块与接口关系示意 ${index}`,card:{heading:`开发费用因素${index}`,takeaway:`功能范围决定工作量${index}`,points:[`正文中的需求依据${index}`]}}));
 const {provider,complete}=makeProvider({content:JSON.stringify({pages})});
 const sourceText="费用取决于登录、订单、支付集成和后续维护";
 const result=await generatePromptForTask({task:makeTask({topic:"做一个小程序多少钱"}),profile:makeProfile(),kind:"image",imageCount:3,sourceText,provider,hasRealProvider:()=>true});
 expect(result.prompts).toHaveLength(3);expect(complete).toHaveBeenCalledTimes(1);
 const input=complete.mock.calls[0][0].messages[1].content;
 expect(input).toContain("一次性规划完整 3 张图");expect(input).toContain("封面、内容、结尾");expect(input).toContain(sourceText);expect(input).toContain("做一个小程序多少钱");
 expect(result.analysis?.hasSource).toBe(true);
});
it("模型再给出大小手机与硬币构图时不会直接接受",async()=>{
 const {provider}=makeProvider({content:"两台手机模型左右并排，左侧手机小，右侧手机大，下面摆硬币堆表示价格"});
 const result=await generatePromptForTask({task:makeTask({topic:"做一个小程序多少钱"}),profile:makeProfile(),kind:"image",provider,hasRealProvider:()=>true});
 expect(result.usedTemplate).toBe(true);expect(result.prompt).toContain("小程序用户端的软件页面示意");expect(result.prompt).not.toContain("两台手机");
});
it("多图张数超限时不调用模型",async()=>{
 const {provider,complete}=makeProvider({content:"test"});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:"image",imageCount:10,provider,hasRealProvider:()=>true});
 expect(result.ok).toBe(false);expect(complete).not.toHaveBeenCalled();
});
it("四张以上保留每页细节预算和统一视觉要求，正文不足不凑图",async()=>{
 const {provider,complete}=makeProvider({content:JSON.stringify({error:"正文只支持三个不同观点，请减少张数"})});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:"image",imageCount:5,provider,hasRealProvider:()=>true});
 expect(result.ok).toBe(false);
 expect(result.error).toContain("三个不同观点");
 const request=complete.mock.calls[0][0];
 expect(request.maxTokens).toBeGreaterThanOrEqual(5000);
 expect(request.messages[1].content).toContain("260–420");
 expect(request.messages[1].content).toContain("在每张 prompt 中完整重复");
 expect(request.messages[1].content).toContain("第4张及以后");
 expect(request.messages[1].content).toContain("不为装饰添加手");
});
it("多图描述重复时不允许直接进入图片生成",async()=>{
 const {provider}=makeProvider({content:JSON.stringify({pages:Array.from({length:3},()=>({prompt:"小程序功能范围需求卡片",card:{heading:"小程序开发",takeaway:"需求决定费用",points:["功能范围影响工作量"]}}))})});
 const result=await generatePromptForTask({task:makeTask({topic:"做一个小程序多少钱"}),profile:makeProfile(),kind:"image",imageCount:3,provider,hasRealProvider:()=>true});
 expect(result.ok).toBe(false);expect(result.error).toContain("描述重复");
});


describe("图片结构化中文文案", () => {
 const card={heading:"小程序开发费用",takeaway:"需求范围影响工作量",points:["先明确功能与接口范围"]};
 it("解析中文文案与无字画面描述，供程序单独排版",async()=>{
  const {provider}=makeProvider({content:JSON.stringify({prompt:"软件需求与接口示意，无文字",card})});
  const result=await generatePromptForTask({task:makeTask({topic:"小程序开发多少钱"}),profile:makeProfile(),kind:"image",provider,hasRealProvider:()=>true});
  expect(result.card).toEqual(card);expect(result.prompt).toBe("软件需求与接口示意，无文字");
 });
 for(const invalid of [{...card,heading:"Mini program cost"},{...card,takeaway:"开发费用为 5000 元"}])it(`拒绝英文或未提供报价：${invalid.takeaway}`,async()=>{
  const {provider}=makeProvider({content:JSON.stringify({prompt:"软件功能示意",card:invalid})});
  const result=await generatePromptForTask({task:makeTask({topic:"小程序开发多少钱"}),profile:makeProfile(),kind:"image",sourceText:"接口集成需要评估",provider,hasRealProvider:()=>true});
  expect(result.usedTemplate).toBe(true);expect(result.card?.heading).toBe("小程序开发多少钱");expect(JSON.stringify(result.card)).not.toContain("5000");
 });
});

it("整组规划会拒绝缺失页、虚构报价和硬件主题",async()=>{
 for(const pages of [[],Array.from({length:3},(_,i)=>({prompt:`软件功能需求${i}`,card:{heading:"小程序开发",takeaway:"售价5000元",points:["功能影响工作量"]}})),Array.from({length:3},()=>({prompt:"两台手机模型与硬币堆",card:{heading:"小程序开发",takeaway:"需求决定费用",points:["功能影响工作量"]}}))]) {
  const {provider,complete}=makeProvider({content:JSON.stringify({pages})});
  const result=await generatePromptForTask({task:makeTask({topic:"小程序多少钱"}),profile:makeProfile(),kind:"image",imageCount:3,provider,hasRealProvider:()=>true});
  expect(result.ok).toBe(false);expect(complete).toHaveBeenCalledTimes(1);
 }
});
it("图片规划截断时只精简重试一次，仍为空才使用模板",async()=>{
 const {provider,complete}=makeProvider({content:"",finishReason:"length"});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:"image",provider,hasRealProvider:()=>true});
 expect(complete).toHaveBeenCalledTimes(2);expect(result.usedTemplate).toBe(true);
});


it("封面扩充把原构思交给模型，无服务时仍保留构思而不是替换为模板", async () => {
 const concept="暖色编辑插画，软件需求模块居右，左侧留白";
 const {provider,complete}=makeProvider({content:"按原构思扩充的画面"});
 await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:"image",imagePurpose:"cover",imageConcept:concept,provider,hasRealProvider:()=>true});
 const messages=complete.mock.calls[0][0].messages;
 expect(messages[0].content).toContain("封面");
 expect(messages[1].content).toContain(concept);
 expect(messages[1].content).toContain("保留当前单张指定的主题、可见主体、风格和构图");
 const fallback=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:"image",imagePurpose:"cover",imageConcept:concept,hasRealProvider:()=>false});
 expect(fallback.prompt).toContain(concept);
 expect(fallback.prompt).toContain("仅在需要标题排版时预留安全区域");
 const illustration=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:"image",imagePurpose:"illustration",imageConcept:concept,hasRealProvider:()=>false});
 expect(illustration.prompt).toContain("制作正文配图");
 expect(illustration.prompt).not.toContain("仅在需要标题排版时预留安全区域");
 expect((await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:"image",imagePurpose:"cover",imageCount:3,hasRealProvider:()=>false})).ok).toBe(false);
});

it("自动扩充遗漏或改变卡片数量时保留原构思，不交付错数量方案",async()=>{
 const concept="浅木桌面，三张颜色不同的卡片并排，表面空白";
 const {provider,complete}=makeProvider({content:"五张卡片放在办公桌上"});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:"image",imagePurpose:"cover",imageConcept:concept,provider,hasRealProvider:()=>true});
 expect(complete.mock.calls[0][0].messages[1].content).toContain('"count":3');
 expect(result.usedTemplate).toBe(true);
 expect(result.prompt).toContain(concept);
 expect(result.prompt).not.toContain("五张");
 expect(result.notice).toContain("数量");
});

it("封面规划失败仍只采用单张视觉，不把标题与后续截图交给绘图模型",async()=>{
 const result=await generatePromptForTask({task:makeTask({topic:"做一个小程序到底多少钱"}),profile:makeProfile(),kind:"image",imagePurpose:"cover",imageConcept:"首图清单图：大字「多少钱」+6条横排成本项。第2张03-config.png截图。末图交付清单表格。",sourceText:"需求范围和接口集成影响开发工作量。",hasRealProvider:()=>false});
 expect(result.ok).toBe(true);
 expect(result.usedTemplate).toBe(true);
 expect(result.prompt).not.toContain("config.png");
 expect(result.prompt).not.toContain("大字");
 expect(result.prompt).not.toContain("末图");
 expect(result.prompt).toContain("需求");
 expect(result.card?.heading).toContain("小程序");
});

it("自我介绍的规划被截断后重试提炼真正场景，不复用旧标题占位",async()=>{
 const topic="我是谁:接外包的独立开发，从需求到上线全包";
 const legacy=`编辑插画，以“${topic}”中的实际对象与动作作为画面主体，呈现一个具体场景。`;
 const {provider,complete}=makeProvider({content:"",finishReason:"length"});
 complete.mockResolvedValueOnce({content:"",finishReason:"length",reasoning:"正在分析",toolCalls:[]});
 const scene="独立开发者坐在电脑前向客户演示软件，客户指向原型中的功能区域，桌上空白需求纸，人物和电脑为主体，左侧留白";
 complete.mockResolvedValueOnce({content:JSON.stringify({prompt:scene,card:{heading:"接外包的独立开发",takeaway:"从需求沟通到软件交付",points:["接外包做软件"]}}),finishReason:"stop",toolCalls:[]});
 const result=await generatePromptForTask({task:makeTask({topic}),profile:makeProfile(),kind:"image",imagePurpose:"cover",imageConcept:legacy,sourceText:"自我介绍太虚，有人问我做什么，我说接外包做软件。",provider,hasRealProvider:()=>true});
 expect(complete).toHaveBeenCalledTimes(2);
 expect(complete.mock.calls[1][0].maxTokens).toBeGreaterThan(complete.mock.calls[0][0].maxTokens);
 expect(complete.mock.calls[1][0].messages[1].content).not.toContain("实际对象与动作作为画面主体");
 expect(result).toMatchObject({ok:true,prompt:scene});
});
it("模型持续截断且无具体资料时保留描述，不宣称已经生成备用方案",async()=>{
 const {provider,complete}=makeProvider({content:"",finishReason:"length"});
 const result=await generatePromptForTask({task:makeTask({topic:"我是谁"}),profile:makeProfile(),kind:"image",imagePurpose:"cover",provider,hasRealProvider:()=>true});
 expect(complete).toHaveBeenCalledTimes(2);
 expect(result.ok).toBe(false);
 expect(result.prompt).toBeUndefined();
 expect(result.error).toContain("已保留你的描述");
 expect(result.error).not.toContain("已用模板生成");
 expect(result.error).not.toContain("finish_reason");
});

it("自我介绍规划JSON不完整时自动修正一次，不直接退回空泛模板",async()=>{
 const {provider,complete}=makeProvider({content:'{"prompt":"尚未完成'});
 complete.mockResolvedValueOnce({content:'{"prompt":"尚未完成',finishReason:"length",toolCalls:[]});
 const scene="独立开发者在电脑前演示软件，屏幕用无字色块表示功能区域，右侧空白需求纸";
 complete.mockResolvedValueOnce({content:JSON.stringify({prompt:scene,card:{heading:"独立开发全流程",takeaway:"从需求到上线交付",points:["接外包做软件"]}}),finishReason:"stop",toolCalls:[]});
 const result=await generatePromptForTask({task:makeTask({topic:"我是谁:接外包的独立开发，从需求到上线全包"}),profile:makeProfile(),kind:"image",imagePurpose:"cover",provider,hasRealProvider:()=>true});
 expect(complete).toHaveBeenCalledTimes(2);
 expect(result).toMatchObject({ok:true,prompt:scene});
});


it("连续只有推理内容时用任务相关的开发场景兜底，恢复请求保持图片专项方法",async()=>{
 const {provider,complete}=makeProvider({content:"",finishReason:"length",reasoning:"正在分析"});
 const result=await generatePromptForTask({task:makeTask({topic:"我是谁:接外包的独立开发，从需求到上线全包"}),profile:makeProfile(),kind:"image",imagePurpose:"cover",imageStyle:"水彩",provider,hasRealProvider:()=>true});
 expect(result).toMatchObject({ok:true,usedTemplate:true});
 expect(result.prompt).toContain("独立开发者");
 expect(result.prompt).toContain("梳理软件需求");
 expect(result.prompt).toContain("水彩画风");
 expect(result.notice).not.toContain("finish_reason");
 expect(complete).toHaveBeenCalledTimes(2);
 const first=complete.mock.calls[0][0],retry=complete.mock.calls[1][0];
 expect(retry.messages[0].content).toContain("# 人物摄影");
 expect(retry.messages[0].content).toContain("# 产品摄影");
 expect(first.messages[0].content).toContain("# 人物摄影");
 expect(retry.messages[1].content).toContain('"style":"水彩"');
});

it("连续规划失败保留用户已有场景与准确数量",async()=>{
 const {provider}=makeProvider({content:"",finishReason:"length"});
 const concept="三张颜色不同的空白卡片并排放在浅木桌面，俯视构图";
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:"image",imagePurpose:"cover",imageConcept:concept,provider,hasRealProvider:()=>true});
 expect(result).toMatchObject({ok:true,usedTemplate:true});
 expect(result.prompt).toContain(concept);
});


it("五图JSON截断后逐张恢复，不重复请求整组JSON", async()=>{
 const {provider,complete}=makeProvider({content:""});
 complete.mockResolvedValueOnce({content:'{"pages":[',finishReason:"length",toolCalls:[]});
 for(let index=0;index<5;index++) complete.mockResolvedValueOnce({content:JSON.stringify({prompt:`编辑插画，独立开发者梳理第${index}个软件交付环节，米白背景与深紫配色，需求纸与电脑形成焦点`,card:{heading:`交付环节${index}`,takeaway:`解释软件交付的环节${index}`,points:[`正文依据${index}`]}}),finishReason:"stop",toolCalls:[]});
 const result=await generatePromptForTask({task:makeTask({topic:"独立开发从需求到上线"}),profile:makeProfile(),kind:"image",imagePurpose:"illustration",imageCount:5,sourceText:"需求、设计、开发、测试、上线各有不同的交付物",imageStyle:"水彩",provider,hasRealProvider:()=>true});
 expect(result.ok).toBe(true);
 expect(result.prompts).toHaveLength(5);
 expect(complete).toHaveBeenCalledTimes(6);
 for(const [index,call] of complete.mock.calls.slice(1).entries()) {
   expect(call[0].messages[0].content).toContain("规划1张");
   const input=JSON.parse(call[0].messages[1].content);
   expect(input.page).toEqual({index,count:5});
   expect(input.style).toBe("水彩");
   expect(input.previousPages).toHaveLength(index);
 }
});

it("逐页恢复中途失败时交回已完成页，不伪称整组成功或无限重试",async()=>{
 const {provider,complete}=makeProvider({content:"",finishReason:"length"});
 complete.mockResolvedValueOnce({content:"",finishReason:"length",toolCalls:[]});
 complete.mockResolvedValueOnce({content:JSON.stringify({prompt:"开发者在笔记本前梳理需求，空白纸上勾选框区分范围",card:{heading:"明确需求",takeaway:"先确认范围再开发",points:["需求决定工作量"]}}),finishReason:"stop",toolCalls:[]});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:"image",imagePurpose:"illustration",imageCount:5,provider,hasRealProvider:()=>true});
 expect(result.ok).toBe(false);
 expect(result.prompts).toHaveLength(1);
 expect(result.error).toContain("已保留前 1 张");
 expect(complete).toHaveBeenCalledTimes(4);
 expect(result.error).toContain("模型连续返回空内容");
});

it('默认方案占位符解析为真实方案；无文案可按主题生成，显式旧方案不能替换',async()=>{
 const task={...makeTask(),contentId:'c'};
 const content={id:'c',taskId:task.id,channel:task.channel,variants:[{id:'v1',title:'标题',body:'正文',hashtags:[]}]} as never;
 expect(resolvePromptVariant(task,content,'default')).toBe('v1');
 expect(await taskPromptSource(task,'default',async()=>content)).toBe('标题\n正文');
 expect(resolvePromptVariant(makeTask(),null,'default')).toBeUndefined();
 expect(()=>resolvePromptVariant(task,content,'deleted')).toThrow('内容方案已变更');
});

it('模型空响应不把旧整组指令当作成功画面返回',async()=>{
 const {provider}=makeProvider({content:'',finishReason:'stop'});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',imagePurpose:'illustration',imageConcept:'这是整组第 1/2 张。只生成这一张的画面描述\n第 1 张（当前页）：一台电脑\n第 2 张（上下文）：三部手机',provider,hasRealProvider:()=>true});
 expect(result.ok).toBe(false);expect(result.prompt).toBeUndefined();
});

it('快速和标准规划深度独立于模型，重试保留标准要求',async()=>{
 const quick=makeProvider({content:'一台电脑，侧面中景'});
 await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',imageQuality:'quick',provider:quick.provider,hasRealProvider:()=>true});
 expect(quick.complete.mock.calls[0][0].messages[0].content).toContain('快速档');
 expect(quick.complete.mock.calls[0][0].messages[1].content).toContain('100–180');
 const standard=makeProvider({content:'',finishReason:'length'});
 await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',imageQuality:'standard',provider:standard.provider,hasRealProvider:()=>true});
 expect(standard.complete.mock.calls[0][0].messages[0].content).toContain('标准档');
 expect(standard.complete.mock.calls[0][0].messages[1].content).toContain('260–420');
 expect(standard.complete.mock.calls[1][0].messages[0].content).toContain('标准档');
 for(const call of standard.complete.mock.calls){
  expect(call[0].messages[0].content).toContain('各档都必须对应当前画面想法');
  expect(call[0].messages[0].content).toContain('不把文件名当成已看过的图片');
  expect(call[0].messages[0].content).toContain('准确中文、代码和标签另放 card');
 }
});
it('未来未开放档位不能被当成标准静默执行',async()=>{
 const {provider,complete}=makeProvider({content:'图'});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',imageQuality:'ultra' as any,provider,hasRealProvider:()=>true});
 expect(result.ok).toBe(false);expect(complete).not.toHaveBeenCalled();
});
it('整组续作从缺失页开始，不重新规划已保存页面',async()=>{
 const card={heading:'检查备份',takeaway:'先确认备份可恢复',points:['核对备份文件']};
 const saved={title:'备份',prompt:'俯拍桌上的备份存储设备，清楚展示连接关系',card};
 const {provider,complete}=makeProvider({content:JSON.stringify({prompt:'侧面中景，电脑旁放置独立告警设备，清晰展示通知关系',card:{heading:'检查监控',takeaway:'确认告警能够送达',points:['验证通知链路']}})});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',imageCount:2,completedPrompts:[saved],provider,hasRealProvider:()=>true});
 expect(result.ok).toBe(true);expect(result.prompts?.[0]).toEqual(saved);expect(complete).toHaveBeenCalledOnce();
 expect(JSON.parse(complete.mock.calls[0][0].messages[1].content).page.index).toBe(1);
});

it('最后一页JSON截断仅重试该页一次，完整保留前五页',async()=>{
 const saved=Array.from({length:5},(_,i)=>({title:`环节${i}`,prompt:`俯拍第${i}个工作环节，桌面卡片相互连接`,card:{heading:`环节${i}`,takeaway:`说明第${i}个环节`,points:['核对当前步骤']}}));
 const {provider,complete}=makeProvider({content:JSON.stringify({prompt:'编辑插画，电脑与告警设备之间清晰的通知路径',card:{heading:'检查监控',takeaway:'确认告警能够送达',points:['验证通知链路']}})});
 complete.mockResolvedValueOnce({content:'{"prompt":"未完成',finishReason:'length',toolCalls:[]});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',imageCount:6,completedPrompts:saved,provider,hasRealProvider:()=>true});
 expect(result.ok).toBe(true);expect(result.prompts?.slice(0,5)).toEqual(saved);expect(result.prompts).toHaveLength(6);
 expect(complete).toHaveBeenCalledTimes(2);
 for(const call of complete.mock.calls)expect(JSON.parse(call[0].messages[1].content).page.index).toBe(5);
 expect(complete.mock.calls[1][0].maxTokens).toBeGreaterThan(complete.mock.calls[0][0].maxTokens!);
});
it('格式连续错误后保留进度并显示可理解的原因',async()=>{
 const saved={title:'备份',prompt:'俯拍桌面的备份设备',card:{heading:'检查备份',takeaway:'确认能够恢复',points:['核对备份文件']}};
 const {provider,complete}=makeProvider({content:'{"prompt":',finishReason:'stop'});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',imageCount:2,completedPrompts:[saved],provider,hasRealProvider:()=>true});
 expect(result.ok).toBe(false);expect(result.prompts).toEqual([saved]);expect(complete).toHaveBeenCalledTimes(2);
 expect(result.error).toContain('JSON不完整或格式无效');expect(result.error).not.toContain('Unexpected');
});

const selfieConcept='手机前置摄像头自拍，一位年轻成年女性，黑色短发，白色棉质上衣，在窗边。面部占画面75%—85%，9:16竖屏，轻微广角，像真实手机自拍视频中的一帧截图。正面看镜头，表情放松，嘴巴自然闭合。左前方自然光，保留真实皮肤纹理、自然唇纹、眼下结构、少量碎发，不过度美颜。';
it('用户自拍构思经过正常规划与失败恢复仍保留，实际参数传入两条路径',async()=>{
 for(const truncated of [false,true]) {
  const {provider,complete}=makeProvider({content:JSON.stringify({prompt:selfieConcept,card:{heading:'窗边自拍',takeaway:'自然生活瞬间',points:['窗边自然光']}})});
  if(truncated)complete.mockResolvedValueOnce({content:'',finishReason:'length',toolCalls:[]});
  const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',imagePurpose:'illustration',imageConcept:selfieConcept,imageModelId:'image-01-live',imageAspectRatio:'9:16',imageReferenceAvailable:true,provider,hasRealProvider:()=>true});
  expect(result).toMatchObject({ok:true,prompt:selfieConcept});
  for(const [input] of complete.mock.calls) {
   const text=input.messages.map((m:any)=>m.content).join('\n');
   expect(text).toContain(selfieConcept);
   expect(text).toContain('image-01-live');
   expect(text).toContain('9:16');
   expect(text).toContain('规划模型未读取参考像素');
   expect(text).toContain('# 人物摄影');
   expect(text).toContain('# 产品摄影');
   expect(text).toContain('不要根据“插图”这个用途把摄影改为插画');
  }
 }
});
it('无服务时保留自拍构图与真实肤理，不改成示意插画',async()=>{
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',imagePurpose:'cover',imageConcept:selfieConcept,imageAspectRatio:'9:16',hasRealProvider:()=>false});
 expect(result).toMatchObject({ok:true,usedTemplate:true});
 expect(result.prompt).toContain(selfieConcept);
 expect(result.prompt).not.toContain('示意皮肤');
 expect(result.prompt).not.toContain('原创示意插画');
});
it('明确的画幅冲突错误不被静默替换成备用画面',async()=>{
 for(const truncated of [false,true]) {
  const {provider,complete}=makeProvider({content:JSON.stringify({error:'当前画幅为4:3，请先调整为9:16'})});
  if(truncated)complete.mockResolvedValueOnce({content:'',finishReason:'length',toolCalls:[]});
  const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',imagePurpose:'illustration',imageConcept:selfieConcept,provider,hasRealProvider:()=>true});
  expect(result).toEqual(expect.objectContaining({ok:false,error:'当前画幅为4:3，请先调整为9:16'}));
  expect(result.usedTemplate).toBeUndefined();
 }
});
it('产品摄影不套用自拍示例，明确构思优先于软件选题背景',async()=>{
 const concept='白色陶瓷杯置于木桌，右侧柔光表现釉面反射，保留干净新品表面';
 const {provider,complete}=makeProvider({content:concept});
 const result=await generatePromptForTask({task:makeTask({topic:'小程序开发费用'}),profile:makeProfile(),kind:'image',imagePurpose:'illustration',imageConcept:concept,provider,hasRealProvider:()=>true});
 expect(result).toMatchObject({ok:true,prompt:concept});
 expect(result.usedTemplate).toBeUndefined();
 const system=complete.mock.calls[0][0].messages[0].content;
 expect(system).toContain('商品新品不强加划痕、灰尘或磨损');
 expect(system).not.toContain('75%—85%');
});

it('图片规划与截断恢复都携带任务创作原话',async()=>{
 const complete=vi.fn().mockResolvedValue({content:'',finishReason:'length'});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',creativeContext:'两只白猫在窗边，不出现人物',provider:{name:'fake',complete},hasRealProvider:()=>true});
 expect(complete).toHaveBeenCalledTimes(2);
 for(const [request] of complete.mock.calls)expect(JSON.stringify(request.messages)).toContain('两只白猫在窗边，不出现人物');
 expect(result.ok).toBe(false);expect(result.usedTemplate).not.toBe(true);expect(result.error).toContain('不会改用通用模板');
});
it('有用户系列构思时失败不能退回按主题拼接的系列',async()=>{
 const {provider}=makeProvider({content:'',finishReason:'stop'});
 const result=await generatePromptForTask({task:makeTask(),profile:makeProfile(),kind:'image',imageCount:2,imageConcept:'第一张窗边的猫；第二张雨中的树',provider,hasRealProvider:()=>false});
 expect(result.ok).toBe(false);expect(result.prompts).toBeUndefined();
});
