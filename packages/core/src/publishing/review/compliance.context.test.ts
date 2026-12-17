import { describe, expect, it } from "vitest";
import { checkCompliance } from "./compliance";

/**
 * 极限词的**语境豁免**(2026-09-24)。
 *
 * 起因是一次真机:一篇知乎文章在发布闸门上被拦,报「合规阻断 2 项:第一、万能」,
 * 而原文是「**第一**,小活儿这样搞成本偏高」与「这套做法**不是万能的**」—— 一个是序号,
 * 一个是否定,两处都不是广告承诺。子串匹配不认语境,于是正常表达发不出去。
 *
 * 这组测试的真正职责是**守住另一边**:豁免不能宽到放走真的宣称。下面「仍然要拦」
 * 的用例比「不该拦」的更重要 —— 漏判的代价是广告法罚则,而且发布不可逆。
 */

const hit = (text: string, term: string) =>
  checkCompliance(text).issues.some((i) => i.kind === "banned_word" && i.term === term);

describe("「第一」:序号不拦,排名照拦", () => {
  it("客户开口的第一句属于次序描述，不阻断原文", () => {
    const text = "客户加过来第一句：做个小程序多少钱？我经常答不上来——不是不想报，是要做的根本不是一种东西。";
    expect(hit(text, "第一")).toBe(false);
    expect(checkCompliance(text, "xiaohongshu").passed).toBe(true);
    expect(hit("行业第一，客户开口第一句就问价格。", "第一")).toBe(true);
  });
  it("句首枚举不拦(实机原句)", () => {
    expect(hit("说实话,这套做法不通用。第一,小活儿这样搞成本偏高,花两小时拆条目不划算。", "第一")).toBe(false);
  });

  it("「第一、」「第一是」同属枚举", () => {
    expect(hit("我的顺序是这样:第一、先拆验收项;第二、再谈价格。", "第一")).toBe(false);
    expect(hit("要点有两个。第一是把需求写成条目,第二是让客户逐条确认。", "第一")).toBe(false);
  });

  it("后面直接跟量词 = 序数(第一次 / 第一步 / 第一时间)", () => {
    expect(hit("这是我第一次接外包,第一步就是把需求拆开。", "第一")).toBe(false);
    expect(hit("出问题第一时间同步客户,别拖到验收。", "第一")).toBe(false);
  });

  it("⚠️ 前面挂着名词的照拦 —— 后面同样是逗号也不行", () => {
    // 只看后面的话,「行业第一,」会和「第一,小活儿…」长得一模一样。
    expect(hit("我们是行业第一,值得信赖。", "第一")).toBe(true);
    expect(hit("销量第一的方案", "第一")).toBe(true);
    expect(hit("这套课排名第一。", "第一")).toBe(true);
  });

  it("⚠️ 一篇里既有序号又有宣称:只要有一处真的就得拦", () => {
    expect(hit("第一,先拆需求。另外我们是行业第一。", "第一")).toBe(true);
  });
});

describe("否定语境:紧挨着才算否定", () => {
  it("「不是万能的」「并非最好」不拦", () => {
    expect(hit("说实话,这套做法不是万能的。", "万能")).toBe(false);
    expect(hit("我的方案并非最好,只是够用。", "最好")).toBe(false);
    expect(hit("这不算最优解,但成本低。", "最优")).toBe(false);
  });

  it("⚠️ 「不仅是…」是强调不是否定,必须照拦", () => {
    // 句子里有个「不」就放过 = 把闸门拆了。锚在词的紧前面才挡得住这一类。
    expect(hit("它不仅是全网第一,还便宜。", "全网第一")).toBe(true);
    expect(hit("我们不但最好,而且最快。", "最好")).toBe(true);
  });

  it("⚠️ 正面宣称照拦", () => {
    expect(hit("这是万能模板,拿去直接用。", "万能")).toBe(true);
    expect(hit("全网最好的方案。", "最好")).toBe(true);
  });
});

describe("闸门整体行为", () => {
  it("两处误报都消掉之后,这段文字能过闸", () => {
    const text = "说实话,这套做法不是万能的。第一,小活儿这样搞成本偏高;第二,遇到不愿细看文档的客户只能退回口头确认。";
    expect(checkCompliance(text).passed).toBe(true);
  });

  it("真的宣称仍然过不了闸", () => {
    expect(checkCompliance("行业第一的万能模板").passed).toBe(false);
  });
});
