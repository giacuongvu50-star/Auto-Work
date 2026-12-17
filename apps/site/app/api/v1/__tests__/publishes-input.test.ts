import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "../publishes/route";
import { withTenant } from "@/lib/db/tenantDb";
import { capturePublishedNote } from "@/lib/db/publishedNoteRepo";

vi.mock("@/lib/api/requireAuth", () => ({ requireAuth: async () => ({ user: { id: "user" } }) }));
vi.mock("@/lib/db/tenantDb", () => ({ withTenant: vi.fn() }));
vi.mock("@/lib/db/publishedNoteRepo", () => ({ capturePublishedNote: vi.fn() }));

beforeEach(() => vi.clearAllMocks());
const request = (body: unknown) => new Request("http://localhost/api/v1/publishes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

it.each([
  { capture: {}, record: {} },
  { capture: null, record: { id: "r", taskId: "t", url: "https://example.com/note" } },
  { capture: {}, record: false },
])("同时存在 capture 与 record 时拒绝请求，不访问数据库：%j", async body => {
  const response = await POST(request(body));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "capture 与 record 不能同时传入" });
  expect(withTenant).not.toHaveBeenCalled();
  expect(capturePublishedNote).not.toHaveBeenCalled();
});

it("仅传 capture 时继续进入原有采集分支", async () => {
  const result = { url: "https://example.com/note", message: "已保存" };
  vi.mocked(capturePublishedNote).mockResolvedValue(result);
  vi.mocked(withTenant).mockImplementation(async (_id, callback) => callback({} as never));
  const response = await POST(request({ capture: { taskId: "t" } }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(result);
  expect(capturePublishedNote).toHaveBeenCalledWith({}, { taskId: "t" });
});
