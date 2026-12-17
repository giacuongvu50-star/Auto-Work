import { describe, expect, it, vi } from "vitest";

/**
 * `read_help` —— 合伙人回答「这个软件怎么用」的唯一依据。
 *
 * 它的风险不是答错一条,而是**在没有依据时自信地编一个按钮**。所以这里盯的是
 * 「查不到时返回什么」:必须是目录 + 一句「没命中就说不确定」,而不是硬凑一条。
 */

vi.mock("../repo", () => ({
  getActiveProfile: vi.fn(async () => null),
  getContent: vi.fn(),
  getPlanTask: vi.fn(),
  updateContent: vi.fn(),
  listMediaAccounts: vi.fn(async () => []),
  listPublishOverview: vi.fn(async () => []),
  getLastPageText: vi.fn(async () => ""),
  getLatestDiagnosis: vi.fn(async () => null),
  getLatestStrategy: vi.fn(async () => null),
  saveDiagnosis: vi.fn(),
  savePlan: vi.fn(),
  saveProfile: vi.fn(),
  saveStrategy: vi.fn(),
  setLastPageText: vi.fn(),
}));
vi.mock("../events", () => ({ emitToRenderer: vi.fn() }));
vi.mock("../fetcher", () => ({ fetchPageText: vi.fn() }));
vi.mock("../comments/analysis/commentInsight", () => ({ buildActiveProfileCommentInsight: vi.fn(async () => null) }));

const { executeTool, TOOL_DEFS, TOOL_LABELS } = await import("./tools");
const run = (args: Record<string, unknown>) =>
  executeTool("read_help", JSON.stringify(args), {} as never, new AbortController().signal);

it.each([null, {id:'strategy',profileId:'p'}, {id:'strategy',profileId:'p',confirmedAt:1}])('only confirmed strategy permits handoff: %j', async strategy => {
 const repo=await import('../repo');
 vi.mocked(repo.getActiveProfile).mockResolvedValueOnce({id:'p',kind:'product',name:'Product',problem:'Problem',targetUsers:'Users'} as never);
 vi.mocked(repo.getLatestStrategy).mockResolvedValueOnce(strategy as never);
 const draft={date:'2026-10-30',channel:'xiaohongshu',format:'note',topic:'Topic',goal:'Goal',title:'Title',body:'Body',hashtags:[],coverIdea:'Cover',mediaKind:'images',mediaPlan:['Image']};
 const out=await executeTool('prepare_content_handoff',JSON.stringify(draft),{} as never,new AbortController().signal);
 expect(out.ok).toBe(Boolean(strategy?.confirmedAt));
 if(out.ok)expect(JSON.parse(out.resultForLLM)).toMatchObject({schema:'gravity.content-handoff.v1',profileId:'p'});
 else {
  expect(out.resultForLLM).not.toContain('gravity.content-handoff.v1');
  expect(JSON.parse(out.resultForLLM)).toMatchObject({code:'STRATEGY_NOT_CONFIRMED'});
  expect(out.uiSummary).toContain('工作台');
  expect(JSON.parse(out.resultForLLM).error).toContain('确认这个方向');
 }
});

describe("read_help", () => {
  it("已注册,两个参数都可选(不给参数就是要目录)", () => {
    const def = TOOL_DEFS.find((t) => t.name === "read_help");
    expect(def).toBeTruthy();
    expect(def?.parameters.required ?? []).toEqual([]);
    expect(TOOL_LABELS.read_help).toBeTruthy();
  });

  it("按用户原话命中条目", async () => {
    const out = await run({ query: "配对码在哪填" });
    const payload = JSON.parse(out.resultForLLM);
    expect(out.ok).toBe(true);
    expect(payload.topics.map((t: { id: string }) => t.id)).toContain("browser-extension");
    expect(payload.note).toContain("不要推测");
    expect(out.uiSummary).toContain("已查产品说明");
  });

  /** 没命中时**不能**硬给一条:给目录 + 让它承认不确定 */
  it("没命中 → 返回目录,并要求「不沾边就说不确定」", async () => {
    const payload = JSON.parse((await run({ query: "今天上海天气" })).resultForLLM);
    expect(payload.topics).toEqual([]);
    expect(payload.index.length).toBeGreaterThan(5);
    expect(payload.note).toContain("不确定");
  });

  it("按 id 精确取;id 不存在时失败并附目录(让它重挑)", async () => {
    const hit = JSON.parse((await run({ topicId: "partner" })).resultForLLM);
    expect(hit.topics[0].id).toBe("partner");

    const miss = await run({ topicId: "不存在" });
    expect(miss.ok).toBe(false);
    expect(JSON.parse(miss.resultForLLM).index.length).toBeGreaterThan(0);
  });

  it("只读:不改任何状态", async () => {
    expect((await run({ query: "怎么发布" })).stateChanged).toBe(false);
  });
});

it.each(['{"title":"未完成', 'null', '[]', '"text"', '{"text":"第一行\n未转义"}'])("invalid arguments do not execute a tool: %s", async source => {
 const { getActiveProfile } = await import('../repo');
 vi.mocked(getActiveProfile).mockClear();
 const out = await executeTool('prepare_content_handoff', source, {} as never, new AbortController().signal);
 expect(out.ok).toBe(false);
 expect(out.stateChanged).toBe(false);
 expect(JSON.parse(out.resultForLLM)).toMatchObject({code:'INVALID_TOOL_ARGUMENTS', executed:false});
 expect(getActiveProfile).not.toHaveBeenCalled();
});
it.each(['\n', '\r\n'])('完整 JSON 围栏兼容换行 %j，不猜测缺失参数', async newline => {
 const out = await executeTool('read_help', ['```json', '{"query":"配对码"}', '```'].join(newline), {} as never, new AbortController().signal);
 expect(out.ok).toBe(true);
});

it.each([
 {format:'article',mediaKind:'video'},
 {format:'note',mediaKind:'video'},
])('行动卡工具拒绝不支持的形式及视频误标为图文：%j',async fields=>{
 const {getActiveProfile}=await import('../repo');vi.mocked(getActiveProfile).mockClear();
 const args={date:'2026-10-28',channel:'xiaohongshu',topic:'独居生活',goal:'分享',title:'我的一天',body:'原视频脚本',...fields};
 await expect(executeTool('prepare_content_handoff',JSON.stringify(args),{} as never,new AbortController().signal)).rejects.toThrow('不匹配');
 expect(getActiveProfile).not.toHaveBeenCalled();
});
