import { beforeEach, expect, it, vi } from "vitest";
import { channelListForPrompt, type ChatMessage, type LLMRequest } from "@gravity/core";
import { PERSONAL_GREETING, PRODUCT_GREETING } from "../../../../../packages/core/src/prompts/discovery";
import { mockDiscovery } from "./discovery";
const state=vi.hoisted(()=>({messages:[] as ChatMessage[],line:"personal",profile:null as any,requests:[] as LLMRequest[],mode:"fake",recommend:false,events:[] as any[]}));
vi.mock("../chat/memory/chatMemory", () => ({
  chatMemoryContext: () => "test-context", checkChatMemory: async () => ({ messages: state.messages, memory: { revision: 0, enabled: true, archives: [] } }),
  readChatMemory: async () => ({ messages: state.messages, memory: { revision: 0, enabled: true, archives: [] } }),
}));
vi.mock("../events",()=>({emitToRenderer:(_channel:string,event:unknown)=>state.events.push(event)}));
vi.mock("../llmProvider",()=>({currentProvider:()=>({name:state.mode,complete:async(req:LLMRequest)=>{state.requests.push(req);if(state.recommend && state.requests.length===1)return {content:"",toolCalls:[{id:"r",name:"recommend_tracks",argumentsJson:"{}"}],finishReason:"tool_calls"};return {content:"收到。最近有哪件小事让你愿意多花一点时间？",toolCalls:[],finishReason:"stop"};}})}));
const tool=vi.hoisted(()=>vi.fn(async()=>({ok:true,stateChanged:true,uiSummary:"saved",resultForLLM:"{}"})));
vi.mock("./tools",()=>({TOOL_DEFS:[],TOOL_LABELS:{},executeTool:tool}));
vi.mock("../repo",()=>({
 getWorkbenchSnapshot:async()=>({line:state.line,profile:state.profile,diagnosis:null,strategy:null,activePlan:null}),
 getActiveProfile:async()=>state.profile,getActiveLine:async()=>state.line,setActiveLine:async(line:string)=>{state.line=line;},
 setLastPageText:async()=>{},getActiveSessionId:async()=>"s",ensureActiveSession:async()=>"s",createSession:async()=>({id:"s"}),
 createWorkspace:async(input:{line:"personal"|"product"})=>{state.line=input.line;state.messages.push({id:"opening",sessionId:"s",role:"assistant",content:input.line==="personal"?PERSONAL_GREETING:PRODUCT_GREETING,createdAt:Date.now()});return {profile:{id:"pending",setupStatus:"pending"},session:{id:"s"}};},
 listMessages:async()=>state.messages,
 addChatMessage:async(_id:string,role:ChatMessage["role"],content:string)=>{state.messages.push({id:String(state.messages.length),sessionId:"s",role,content,createdAt:Date.now()});},
}));
import { getHistory, sendMessage, startLine } from "./service";
beforeEach(()=>{state.messages=[];state.line="personal";state.profile=null;state.requests=[];state.events=[];state.mode="fake";state.recommend=false;tool.mockReset();tool.mockResolvedValue({ok:true,stateChanged:true,uiSummary:"saved",resultForLLM:"{}"});});
it.each(["personal", "product"])("%s 对话携带当前渠道范围，旧推荐不能扩大可选项", async line => {
 state.line = line;
 state.messages = [{ id:"old", sessionId:"s", role:"assistant", content:"你打算主做小红书、知乎、公众号还是抖音？", createdAt:1 }];
 await sendMessage("还没有选好平台，可以先问我更习惯图文还是视频。");
 const system = state.requests[0].messages.find(message => message.role === "system")!.content;
 expect(system).toContain(`Gravity 当前的渠道范围仅为：${channelListForPrompt()}。`);
 expect(system).toContain("旧对话、历史策略或助手先前的推荐不能扩大当前范围");
 expect(system).toContain("仅当用户本轮主动问到清单外平台");
 expect(system).toContain('小红书(xiaohongshu)：format=note, mediaKind=images');
 expect(system).toContain('不代表平台本身不支持其他形式');
 expect(system).toContain('不把视频改成图文');
 expect(tool).not.toHaveBeenCalled();
});
it.each(["不要选定赛道「AI 工具」", "别人说“选定赛道「AI 工具」”", "不要生成30天计划"])("offline mode also respects refusal and quoted instructions: %s",async text=>{
 state.mode="mock";state.profile={id:"p",kind:"personal",name:"已有档案",background:"行政"};
 await sendMessage(text);
 expect(tool).not.toHaveBeenCalled();
 expect(state.messages.at(-1)?.content).not.toContain("定位方案已生成");
 expect(state.events.filter(e=>e.type==="tool-start")).toHaveLength(0);
});
it("unanswered stored openings display the new greeting without changing the stored row",async()=>{
 for(const [old,next] of [["好,我们从了解你开始。简单聊聊:\n1. 你的职业背景和擅长的事;",PERSONAL_GREETING],["好,我们来把你的产品档案建起来。可以一次性告诉我:\n1. 产品叫什么?",PRODUCT_GREETING]]){
  state.messages=[{id:"old",sessionId:"s",role:"assistant",content:old,createdAt:1}];
  expect((await getHistory()).messages[0]).toMatchObject({id:"old",createdAt:1,content:next});
  expect(state.messages[0].content).toBe(old);
 }
});
it("answered conversations and custom openings retain their original history",async()=>{
 const old="好,我们从了解你开始。简单聊聊:";
 state.messages=[{id:"old",sessionId:"s",role:"assistant",content:old,createdAt:1},{id:"user",sessionId:"s",role:"user",content:"我做行政",createdAt:2}];
 expect((await getHistory()).messages[0].content).toBe(old);
 state.messages=[{id:"custom",sessionId:"s",role:"assistant",content:"自定义开场",createdAt:1}];
 expect((await getHistory()).messages[0].content).toBe("自定义开场");
});
it('未作答的旧版个人开场升级为想法引导，不改写已回答的历史',async()=>{
 const old='不用现在就想好做什么账号，我们可以边聊边找方向。\n\n先从你熟悉的日常开始：最近，你主要把时间花在什么事情上？';
 state.messages=[{id:'old-opening',sessionId:'s',role:'assistant',content:old,createdAt:1}];
 expect((await getHistory()).messages[0].content).toBe(PERSONAL_GREETING);
 state.messages.push({id:'answer',sessionId:'s',role:'user',content:'我想记录生活',createdAt:2});
 expect((await getHistory()).messages[0].content).toBe(old);
});
it("personal/product starts with one concrete question instead of a questionnaire",async()=>{
 for(const line of ["personal","product"] as const){state.messages=[];await startLine(line);expect(state.messages[0].content).toBe(line==="personal"?PERSONAL_GREETING:PRODUCT_GREETING);expect((state.messages[0].content.match(/？/g)??[])).toHaveLength(1);}
});
it("待完善空间重新进入时恢复原会话，不重复追加开场白",async()=>{
 state.profile={id:"pending-space",kind:"personal",name:"未命名起号空间",setupStatus:"pending"};
 state.messages=[{id:"already-saved",sessionId:"s",role:"user",content:"还没聊完的方向",createdAt:1}];
 const history=await startLine("personal");
 expect(history.sessionId).toBe("s");expect(history.messages).toHaveLength(1);
 expect(history.messages[0].content).toBe("还没聊完的方向");
});
it("real provider receives progressive guidance and full accumulated answers before saving",async()=>{
 await startLine("personal");await sendMessage("我在做行政，没什么特别擅长的");await sendMessage("同事常让我整理表格");
 const req=state.requests.at(-1)!;expect(req.messages[0].content).toContain("<discovery_guidance>");
 expect(req.messages.filter(m=>m.role==="user").map(m=>m.content)).toEqual(["我在做行政，没什么特别擅长的","同事常让我整理表格"]);
 expect(tool).not.toHaveBeenCalled();
});
it("established profiles do not restart the discovery interview",async()=>{
 state.profile={id:"p",kind:"personal",name:"已有档案",background:"行政"};await sendMessage("接着推荐赛道");
 expect(state.requests[0].messages[0].content).not.toContain("<discovery_guidance>");
});
it('已建个人档案也保留引导原则和完整想法，不只传职业摘要',async()=>{
 state.profile={id:'p',kind:'personal',name:'日常',background:'独居',interests:'单人vlog',notes:'只想记录自己的生活，不想教别人',resources:'手机',monetizationGoal:'暂不考虑变现'};
 await sendMessage('我还不知道第一条拍什么');
 const system=state.requests[0].messages[0].content;
 expect(system).toContain('<user_led_creative_policy>');
 expect(system).toContain('只想记录自己的生活，不想教别人');
 expect(system).toContain('暂不考虑变现');
 expect(system).not.toContain('<discovery_guidance>');
 expect(tool).not.toHaveBeenCalled();
});
it("offline walkthrough does not auto save after one answer or uncertainty",async()=>{
 state.mode="mock";await startLine("personal");await sendMessage("我做行政");await sendMessage("不知道");
 expect(tool).not.toHaveBeenCalled();expect(state.messages.at(-1)?.content).toContain("没关系");
 await sendMessage("帮同事整理表格");await sendMessage("想认识同好");expect(tool).not.toHaveBeenCalled();
 await sendMessage("每周 2 小时");
 const save=tool.mock.calls.find((call:any[])=>call[0]==="save_personal_profile") as any[]|undefined;
 expect(save).toBeDefined();const args=typeof save![1]==="string"?JSON.parse(save![1]):save![1];
 expect(args).toMatchObject({background:"我做行政",interests:"帮同事整理表格",monetizationGoal:"想认识同好",timeBudgetHoursPerWeek:2});
});
it("offline product walkthrough waits for problem, name and real target instead of naming it Gravity",async()=>{
 state.mode="mock";await startLine("product");await sendMessage("帮人整理会议记录");await sendMessage("会记");expect(tool).not.toHaveBeenCalled();await sendMessage("需要整理会议的项目经理");
 const save=tool.mock.calls.find((call:any[])=>call[0]==="save_product_profile") as any[]|undefined;
 expect(save).toBeDefined();const args=typeof save![1]==="string"?JSON.parse(save![1]):save![1];expect(args).toMatchObject({name:"会记",problem:"帮人整理会议记录",targetUsers:"需要整理会议的项目经理"});
});
it.each(["没空","不知道", "每周 200 小时"])("does not invent time from %s",answer=>{
 expect(mockDiscovery("personal",["做行政","整理表格","想认识同好",answer])).toHaveProperty("reply");
});
it("uncertainty keeps the current topic and repeated uncertainty never saves",()=>{
 expect(mockDiscovery("personal",["不知道","不知道"])).toHaveProperty("reply");
 expect(mockDiscovery("personal",["做行政","整理表格","不知道"])).toMatchObject({reply:expect.stringContaining("目标可以边做边明确")});
 expect(mockDiscovery("personal",["做行政","整理表格","想认识同好","不知道"])).toMatchObject({reply:expect.stringContaining("每周先试")});
});
it("accepts natural Chinese time and respects the user's latest correction",()=>{
 const facts=["做行政","整理表格","想认识同好"];
 expect(mockDiscovery("personal",[...facts,"每周两小时"])).toMatchObject({hours:2});
 expect(mockDiscovery("personal",[...facts,"每周 4 小时","每周 1 小时"])).toMatchObject({hours:1});
});
it("离线演示的新建请求不占用背景回答的位置", () => {
 expect(mockDiscovery("personal",["帮我新建一个档案","做行政","整理表格","想认识同好","每周2小时"])).toMatchObject({answers:["做行政","整理表格","想认识同好","每周2小时"],hours:2});
});

it("successful recommendations are presented and persisted without an extra model call",async()=>{
 state.recommend=true;state.profile={id:"p",kind:"personal",name:"已有档案",background:"行政"};
 tool.mockResolvedValueOnce({ok:true,stateChanged:true,uiSummary:"已推荐 2 个赛道",resultForLLM:"{}",directReply:"两个方向：表格教学、办公效率。你更想先尝试哪个？"} as any);
 await sendMessage("推荐赛道");
 expect(state.requests).toHaveLength(1);
 expect(state.events.findIndex(e=>e.type==="state-changed")).toBeLessThan(state.events.findIndex(e=>e.type==="done"));
 expect(state.events.find(e=>e.type==="done")?.content).toContain("表格教学");
 expect(state.messages.at(-1)?.content).toContain("办公效率");
 await sendMessage("我选定表格教学，请生成账号定位方案");
 expect(state.requests.at(-1)?.messages.some(m=>m.role==="assistant" && m.content.includes("表格教学"))).toBe(true);
});

it("明确生成整月计划时，旧版个人档案缺少赛道推荐会先补齐推荐", async () => {
 state.profile={id:"p",kind:"personal",name:"已有档案",background:"行政"};
 await sendMessage("帮我生成30天计划");
 expect(tool).toHaveBeenCalledWith("recommend_tracks", "{}", expect.anything(), expect.anything(), expect.anything(), undefined);
 expect(state.requests[0].messages[0].content).toContain("本轮已自动完成 recommend_tracks");
 expect(state.requests[0].messages[0].content).toContain("不要重复调用");
});

it("普通聊天不会自动触发推荐", async () => {
 state.profile={id:"p",kind:"personal",name:"已有档案",background:"行政"};
 await sendMessage("最近总在想要不要调整工作节奏");
 expect(tool).not.toHaveBeenCalled();
});

it("自动推荐失败时明确告知重试且不重复调用", async () => {
 state.profile={id:"p",kind:"personal",name:"已有档案",background:"行政"};
 tool.mockResolvedValueOnce({ok:false,stateChanged:false,uiSummary:"推荐失败",resultForLLM:'{"ok":false}'} as any);
 await sendMessage("帮我生成30天计划");
 expect(tool).toHaveBeenCalledTimes(1);
 expect(state.requests[0].messages[0].content).toContain("推荐失败");
 expect(state.requests[0].messages[0].content).toContain("不要重复调用该工具");
});
it("failed recommendations retain the model recovery path",async()=>{
 state.recommend=true;tool.mockResolvedValueOnce({ok:false,stateChanged:false,uiSummary:"推荐失败",resultForLLM:'{"ok":false}'});
 await sendMessage("推荐赛道");expect(state.requests).toHaveLength(2);
 expect(state.events.find(e=>e.type==="done")?.content).not.toContain("两个方向");
});

it.each([true, false])("自动推荐结果为 %s 时也拦截模型重复调用", async ok => {
 state.profile={id:"p",kind:"personal",name:"已有档案",background:"行政"};
 state.recommend=true;
 tool.mockResolvedValueOnce({ok,stateChanged:ok,uiSummary:ok?"已推荐":"推荐失败",resultForLLM:JSON.stringify({ok})});
 await sendMessage("帮我生成30天计划");
 expect(tool).toHaveBeenCalledTimes(1);
});
it("首轮模型保留当前选中的作品上下文", async () => {
 state.profile={id:"p",kind:"personal",name:"已有档案",background:"行政"};
 await sendMessage("看看这篇", [], {page:"review",selection:{kind:"content",id:"selected-content-383",label:"当前选中的草稿"}});
 expect(state.requests[0].messages[0].content).toContain("selected-content-383");
 expect(state.requests[0].messages[0].content).toContain("当前选中的草稿");
});


it.each([["你好", "off"], ["分析一下这个选题", "low"], ["深入分析两个起号方案", "high"]])("chat sends automatic effort for %s", async (text, effort) => {
 await sendMessage(text); expect(state.requests[0].reasoningEffort).toBe(effort);
 const system = state.requests[0].messages[0].content;
 expect(system.indexOf("先理解用户这一轮需要什么")).toBeLessThan(system.indexOf("# 当前工作状态"));
});
