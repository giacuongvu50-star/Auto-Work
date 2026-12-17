import { describe, expect, it } from "vitest";
import {
  describeViewContext,
  parseViewContext,
  sanitizeViewContext,
  serializeViewContext,
  viewPageLabel,
} from "./chat-context";

/**
 * 视图上下文是**跨进程 + 落库**的东西:渲染层送来、主进程拼进提示词、数据库长期保存。
 * 所以这里盯的是两头 —— 进来的要收干净,出去的(读历史)要对坏数据免疫。
 */

describe("sanitizeViewContext:进主进程那一道", () => {
  it("只有页面也是合法的(在哪问,意思不同)", () => {
    expect(sanitizeViewContext({ page: "data" })).toEqual({ page: "data" });
  });

  it("页面缺失 / 不是字符串 → 整条丢掉,不做部分修复", () => {
    expect(sanitizeViewContext({ selection: { kind: "content", id: "c1", label: "x" } })).toBeUndefined();
    expect(sanitizeViewContext({ page: 42 })).toBeUndefined();
    expect(sanitizeViewContext(null)).toBeUndefined();
    expect(sanitizeViewContext("review")).toBeUndefined();
  });

  /** 半个上下文比没有更难查:选中对象不合法就只留页面,而不是编一个 id 出来 */
  it("选中对象不合法 → 只留页面", () => {
    expect(sanitizeViewContext({ page: "review", selection: { kind: "不认识的类型", id: "c1", label: "x" } }))
      .toEqual({ page: "review" });
    expect(sanitizeViewContext({ page: "review", selection: { kind: "content", id: "", label: "x" } }))
      .toEqual({ page: "review" });
  });

  it("label 压空白并截断(它要进提示词、进徽章、进库,不能由页面塞一整段正文)", () => {
    const long = "标".repeat(200);
    const out = sanitizeViewContext({ page: "review", selection: { kind: "content", id: "c1", label: `  ${long}  ` } });
    expect(out?.selection?.label.length).toBe(60);
    expect(sanitizeViewContext({ page: "review", selection: { kind: "task", id: "t1", label: "多  行\n标题" } })?.selection?.label)
      .toBe("多 行 标题");
  });
});

describe("序列化 / 反序列化:库里是字符串,内存里是对象", () => {
  it("来回一趟不变形", () => {
    const ctx = { page: "review", selection: { kind: "content" as const, id: "c1", label: "三个坑" } };
    expect(parseViewContext(serializeViewContext(ctx))).toEqual(ctx);
  });

  it("没有上下文存成 null,不存空对象", () => {
    expect(serializeViewContext(undefined)).toBeNull();
  });

  /** 老消息这列是 NULL、手改过的行可能是半截 JSON —— 读历史不能因为这个炸掉 */
  it("NULL / 坏 JSON / 形状不对,一律当没有", () => {
    expect(parseViewContext(null)).toBeUndefined();
    expect(parseViewContext("")).toBeUndefined();
    expect(parseViewContext("{不是 json")).toBeUndefined();
    expect(parseViewContext('{"selection":{"kind":"content"}}')).toBeUndefined();
  });

  it("对象直接传进来也认(API 那条路返回的可能已经是对象)", () => {
    expect(parseViewContext({ page: "data" })).toEqual({ page: "data" });
  });
});

describe("给模型看的那句话", () => {
  it("有选中对象时点名它,并说清代词指的是谁", () => {
    const line = describeViewContext({ page: "review", selection: { kind: "content", id: "c1", label: "三个坑" } });
    expect(line).toContain("内容审核中心");
    expect(line).toContain("「三个坑」");
    expect(line).toContain("c1");
    expect(line).toContain("这个");
  });

  it("没有选中对象时只说页面,**不编**一个对象出来", () => {
    const line = describeViewContext({ page: "data" });
    expect(line).toContain("数据中心");
    expect(line).toContain("没有选中具体对象");
  });

  it("没有上下文就是空串(系统消息里不会多出一段废话)", () => {
    expect(describeViewContext(undefined)).toBe("");
  });

  it("认不出的页面用原 id,不编中文名", () => {
    expect(viewPageLabel("某个未来页面")).toBe("某个未来页面");
  });
});

it('引导文案版本随消息保留，非法版本不参与上下文',()=>{
 const context={page:'chat',selection:{kind:'task' as const,id:'t',label:'作品',variantId:'v2'}};
 expect(parseViewContext(serializeViewContext(context))).toEqual(context);
 expect(describeViewContext(context)).toContain('当前文案版本 id: v2');
 for(const variantId of [42,'','x'.repeat(121)])expect(sanitizeViewContext({...context,selection:{...context.selection,variantId}})).toEqual({page:'chat'});
 expect(sanitizeViewContext({...context,selection:{...context.selection,kind:'account'}})).toEqual({page:'chat'});
});
