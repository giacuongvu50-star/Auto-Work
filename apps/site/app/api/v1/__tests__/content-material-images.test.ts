import { beforeEach, expect, it, vi } from "vitest";

const { set } = vi.hoisted(() => ({ set: vi.fn() }));
vi.mock("@/lib/api/requireAuth", () => ({ requireAuth: async () => ({ user: { id: "user" } }) }));
vi.mock("@/lib/db/activeProfile", () => ({ activeProfileId: async () => "profile" }));
vi.mock("@/lib/db/tenantDb", () => ({ withTenant: async (_id: string, callback: (db: unknown) => unknown) => {
  const db = {
    transaction: async (fn: (tx: unknown) => unknown) => fn(db),
    select: () => ({ from: () => ({ where: () => ({ for: async () => [{id:"content",variants:[],usedAssetIds:[]}] }) }) }),
    update: () => ({ set: (patch: unknown) => { set(patch); return { where: () => ({ returning: async () => [{ id: "content", ...(patch as object) }] }) }; } }),
  };
  return callback(db);
} }));
import { PATCH } from "../contents/[contentId]/route";

beforeEach(() => { set.mockClear(); });
const body = "正文\n[素材:步骤]\n[素材:结果]";
function save(materialImages: unknown) {
  return PATCH(new Request("http://localhost/api/v1/contents/content", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ variants: [{ id: "v", title: "标题", body, hashtags: [], materialImages }], usedAssetIds: ["image"] }) }), { params: Promise.resolve({ contentId: "content" }) });
}
it("保存正文位置绑定时保留素材编号与空位置，丢弃额外字段", async () => {
  expect((await save({ body, assetIds: [null, "image"], extra: "ignored" })).status).toBe(200);
  expect(set).toHaveBeenCalledWith(expect.objectContaining({ variants: [expect.objectContaining({ materialImages: { body, assetIds: [null, "image"] } })], usedAssetIds: ["image"] }));
});
it("正文已经修改时使旧位置绑定失效，仍允许正常保存文案", async () => {
  expect((await save({ body: "旧正文", assetIds: ["image"] })).status).toBe(200);
  expect(set.mock.calls[0][0].variants[0]).not.toHaveProperty("materialImages");
});
it.each([{ body, assetIds: [42] }, { body, assetIds: Array(51).fill("image") }, { body, assetIds: [""] }, { body: 1, assetIds: [] }])("拒绝损坏的图片位置绑定 %j", async binding => {
  expect((await save(binding)).status).toBe(400);
  expect(set).not.toHaveBeenCalled();
});


it("保留明确封面绑定并拒绝非法素材编号", async () => {
 for (const coverAssetId of ["cover", 42, ""]) {
   set.mockClear();
   const response = await PATCH(new Request("http://localhost/api/v1/contents/content", {method:"PATCH", headers:{"content-type":"application/json"},body:JSON.stringify({variants:[{id:"v",title:"标题",body,hashtags:[],coverAssetId}]})}), {params:Promise.resolve({contentId:"content"})});
   expect(response.status).toBe(coverAssetId === "cover" ? 200 : 400);
   if (coverAssetId === "cover") expect(set.mock.calls[0][0].variants[0].coverAssetId).toBe("cover"); else expect(set).not.toHaveBeenCalled();
 }
});
