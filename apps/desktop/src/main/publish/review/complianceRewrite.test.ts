import { expect, it, vi } from "vitest";
import { rewriteForCompliance } from "./complianceRewrite";
vi.mock("@gravity/core", async importOriginal => ({ ...await importOriginal<typeof import("@gravity/core")>(),
  reviseVariant: vi.fn(async (_provider, input) => ({ ...input.variant, id: "new", body: "具体使用过程" })),
  reviewComplianceVariants: vi.fn(async (_provider, variants) => { const { locateComplianceForVariant } = await importOriginal<typeof import("@gravity/core")>(); return variants.map((v: import("@gravity/core").ContentVariant) => ({ ...v, complianceGuidance: { ...locateComplianceForVariant(v, "bilibili"), findings: locateComplianceForVariant(v, "bilibili").findings.map(f => ({ ...f, verdict: "risk" })) } })); }),
}));
it("按定位问题改写为新方案，保留原稿", async () => {
  const content = { id: "c", channel: "bilibili", variants: [{ id: "v", title: "介绍", body: "行业第一", hashtags: [] }] };
  const update = vi.fn();
  await rewriteForCompliance({ taskId: "t", contentId: "c", variantId: "v" }, {
    getTask: async () => ({ id: "t", contentId: "c", channel: "bilibili" }) as never,
    getContent: async () => content as never, update, provider: {} as never,
  });
  expect(update).toHaveBeenCalledWith("c", { variants: [content.variants[0], expect.objectContaining({ id: "new", body: "具体使用过程" })] });
  const { reviseVariant } = await import("@gravity/core");
  expect(reviseVariant).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ instruction: expect.stringContaining("行业第一") }));
});
it("模型返回期间原稿变化不覆盖新编辑", async () => {
  const update = vi.fn();
  let reads = 0;
  await expect(rewriteForCompliance({ taskId: "t", contentId: "c", variantId: "v" }, {
    getTask: async () => ({ id: "t", contentId: "c", channel: "bilibili" }) as never,
    getContent: async () => ({ id: "c", channel: "bilibili", variants: [{ id: "v", title: "介绍", body: ++reads === 1 ? "行业第一" : "已改好的原文", hashtags: [] }] }) as never,
    update, provider: {} as never,
  })).rejects.toThrow("未保存");
  expect(update).not.toHaveBeenCalled();
});
