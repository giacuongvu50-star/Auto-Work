import { passthroughEditorialReview } from "./editorialReview.testSupport";
import { describe, expect, it } from "vitest";
import type { LLMProvider, LLMRequest } from "../providers/types";
import type { ContentVariant } from "../types";
import { reviseVariant } from "./revise";

/**
 * 改稿引擎。它的产出会**追加成新的一版**(见 `tools.ts` 的 revise_content),
 * 所以这里最要紧的两件事是:新版有**新的 id**(否则追加会变成覆盖,撤销就没了),
 * 以及模型回话不完整时**退回原文**而不是写出一篇半截的稿子。
 */

const original: ContentVariant = {
  id: "v1",
  title: "原标题",
  body: "第一段。\n第二段有点硬。",
  hashtags: ["#原标签"],
  coverIdea: "首图:对比图",
  notes: "原方案说明",
};

function provider(reply: string): LLMProvider {
  return {
    name: "fake",
    complete: async (request: LLMRequest) => (request.messages[0]?.content.startsWith("你是改稿要求核对员") ? {content:JSON.stringify({satisfied:true,violations:[]}),toolCalls:[],finishReason:"stop"} : undefined) ?? passthroughEditorialReview(request) ?? ({ content: reply, toolCalls: [], finishReason: "stop" }),
  } as unknown as LLMProvider;
}

describe("reviseVariant", () => {
  it("改稿调用加载对应平台的 Gravity 文案 Skill", async () => {
    let system = "";
    const capturingProvider = {
      name: "fake",
      complete: async (request: LLMRequest) => {
        system = request.messages[0]?.content ?? "";
        return { content: JSON.stringify({ title: "新标题", body: "新正文" }), toolCalls: [], finishReason: "stop" as const };
      },
    } as LLMProvider;
    await reviseVariant(capturingProvider, { channel: "bilibili", variant: original, instruction: "调整开头" });
    expect(system).toContain("Gravity 文案 Skill");
    expect(system).toContain("观众看见什么、听见什么");
    expect(system).not.toContain("Gravity 的抖音内容以多图");
  });

  it("按模型的产出更新标题 / 正文 / 标签,并给出新 id", async () => {
    const out = await reviseVariant(
      provider(JSON.stringify({ title: "新标题", body: "第一段。\n第二段口语多了。", hashtags: ["#新标签"], notes: "把第二段改口语了" })),
      { channel: "xiaohongshu", variant: original, instruction: "第二段太硬,改口语点" },
    );
    expect(out.id).not.toBe(original.id);
    expect(out.title).toBe("新标题");
    expect(out.body).toContain("口语多了");
    expect(out.hashtags).toEqual(["#新标签"]);
    expect(out.notes).toContain("把第二段改口语了");
  });

  /** 封面建议不在这次修改的范围里(提示词没要它),沿用原版而不是丢掉 */
  it("封面建议沿用原版", async () => {
    const out = await reviseVariant(
      provider(JSON.stringify({ title: "新标题", body: "新正文" })),
      { channel: "xiaohongshu", variant: original, instruction: "改短点" },
    );
    expect(out.coverIdea).toBe("首图:对比图");
  });

  /** 模型少给字段时不能拼出半截稿子 —— 缺什么就用原文的什么 */
  it("正文缺失 / 字段类型不对时退回原文,不产出残稿", async () => {
    const out = await reviseVariant(
      provider(JSON.stringify({ title: 123, hashtags: "不是数组" })),
      { channel: "zhihu", variant: original, instruction: "更专业" },
    );
    expect(out.body).toBe(original.body);
    expect(out.title).toBe(original.title);
    expect(out.hashtags).toEqual(original.hashtags);
    expect(out.notes).toContain("更专业");
  });

  it("抖音可删除配文并修改逐张画面，媒体类型保持不变", async () => {
    const douyin: ContentVariant = {
      ...original,
      body: "旧配文",
      mediaKind: "images",
      mediaPlan: ["旧首图", "旧第二张", "旧第三张"],
    };
    const out = await reviseVariant(
      provider(JSON.stringify({ body: "", mediaPlan: ["新首图", "新第二张", "新第三张"] })),
      { channel: "douyin", variant: douyin, instruction: "删掉配文，画面更清楚" },
    );
    expect(out.body).toBe("");
    expect(out.mediaKind).toBe("images");
    expect(out.mediaPlan).toEqual(["新首图", "新第二张", "新第三张"]);
  });

  /** mock provider 是「跑通流程」用的,不能假装改过 —— 它自己说明这一点 */
  it("mock provider 原样复制一版,并在说明里写清没真改", async () => {
    const out = await reviseVariant(
      { name: "mock" } as unknown as LLMProvider,
      { channel: "xiaohongshu", variant: original, instruction: "改口语" },
    );
    expect(out.body).toBe(original.body);
    expect(out.id).not.toBe(original.id);
    expect(out.notes).toContain("Mock");
  });
});

it('在小红书审校之后检查禁写内容，未通过时只重改一次', async () => {
 const calls: string[]=[];let checks=0;
 const mockProvider={name:'fake',complete:async(request:LLMRequest)=>{
  const system=request.messages[0]!.content!;
  if(system.startsWith('你是改稿要求核对员')){
   calls.push('check');checks++;
   const draft=JSON.parse(request.messages[1]!.content!).draft;
   expect(draft.body).toContain('审校后的正文');
   return {content:JSON.stringify(checks===1?{satisfied:false,violations:['仍保留免费30天和49元价格']}:{satisfied:true,violations:[]}),toolCalls:[],finishReason:'stop' as const};
  }
  const editorial=passthroughEditorialReview(request);
  if(editorial){calls.push('editorial');return editorial;}
  calls.push('revise');
  return {content:JSON.stringify({title:'计划书变成演示稿',body:checks?'审校后的正文：上传计划书，细化方案，再转成PPT。':'审校后的正文：体验版免费30天，49元/月起。'}),toolCalls:[],finishReason:'stop' as const};
 }} as LLMProvider;
 const out=await reviseVariant(mockProvider,{channel:'xiaohongshu',variant:original,instruction:'用户补充要求（优先遵循）：体验版免费30天，49元/月起。这段话不要出现，只是功能介绍。'});
 expect(calls).toEqual(['revise','editorial','check','revise','editorial','check']);
 expect(out.body).not.toMatch(/免费|49元/);
});
it('连续两次不满足删除要求时阻止交付，不回退旧稿',async()=>{
 let checks=0;
 const p={name:'fake',complete:async(r:LLMRequest)=>{
  if(r.messages[0]!.content!.startsWith('你是改稿要求核对员')){checks++;return {content:JSON.stringify({satisfied:false,violations:['残留不需要的部署与多端说明']}),toolCalls:[],finishReason:'stop' as const};}
  return {content:JSON.stringify({title:'功能介绍',body:'不用代码，多端共用一个助手。'}),toolCalls:[],finishReason:'stop' as const};
 }} as LLMProvider;
 await expect(reviseVariant(p,{channel:'bilibili',variant:original,instruction:'不要出现部署与多端说明'})).rejects.toThrow('未替换原方案');
 expect(checks).toBe(2);
});

it('小红书正文、封面和画面同步改写后才核对，不再沿用旧促销画面', async () => {
 const p={name:'fake',complete:async(r:LLMRequest)=>{
  if(r.messages[0]!.content!.startsWith('你是改稿要求核对员')){
   const draft=JSON.parse(r.messages[1]!.content!).draft;
   expect(draft.mediaPlan).toEqual(['上传计划书','展开方案','生成PPT']);
   expect(draft.coverIdea).toBe('计划书变为演示稿');
   expect(JSON.stringify(draft)).not.toMatch(/免费|49元/);
   return {content:JSON.stringify({satisfied:true,violations:[]}),toolCalls:[],finishReason:'stop' as const};
  }
  const review=passthroughEditorialReview(r);if(review)return review;
  expect(r.messages[1]!.content).toContain('收尾：体验版免费30天');
  return {content:JSON.stringify({title:'功能介绍',body:'上传计划书并生成方案，再转换为PPT。',coverIdea:'计划书变为演示稿',mediaPlan:['上传计划书','展开方案','生成PPT']}),toolCalls:[],finishReason:'stop' as const};
 }} as LLMProvider;
 const result=await reviseVariant(p,{channel:'xiaohongshu',variant:{...original,coverIdea:'49元/月',mediaPlan:['收尾：体验版免费30天']},instruction:'只介绍产品功能不讲其他的'});
 expect(result.mediaPlan).toHaveLength(3);
 expect(result.coverIdea).toBe('计划书变为演示稿');
});

it('修改小红书视频配文保留视频类型与分镜，不被模型空数组清掉',async()=>{
 const variant={...original,mediaKind:'video' as const,mediaPlan:['进门放包','做饭','关灯']};
 const out=await reviseVariant(provider(JSON.stringify({title:'下班以后',body:'记录普通一天。',mediaPlan:[]})),{channel:'xiaohongshu',variant,instruction:'把配文写简短'});
 expect(out).toMatchObject({body:'记录普通一天。',mediaKind:'video',mediaPlan:variant.mediaPlan});
 expect(out.id).not.toBe(variant.id);
});
