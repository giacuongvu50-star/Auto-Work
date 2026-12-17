import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ list: vi.fn(), backup: vi.fn(), create: vi.fn(), mirror: vi.fn(), profile: vi.fn(() => "p-1"), messages: vi.fn(), messageBackup: vi.fn(), refreshMessages: vi.fn(), refreshSessions: vi.fn() }));
vi.mock("./apiClient", async (original) => ({ ...(await original<typeof import("./apiClient")>()), apiMode: () => true, apiV1: { listSessions: m.list, createSession: m.create, listMessages: m.messages } }));
vi.mock("./chat/memory/chatMirror", () => ({ captureChatMirror: () => "owner", assertChatMirror: vi.fn(), cachedSessions: m.backup, cacheSession: m.mirror, cachedMessages: m.messageBackup, replaceCachedMessages: m.refreshMessages, replaceCachedSessions: m.refreshSessions }));
vi.mock("./storage", () => ({ getSetting: () => null }));
vi.mock("./localRepo", () => ({ listSessions: m.backup, mirrorInsertSession: m.mirror, getActiveProfileId: m.profile }));
vi.mock("./events", () => ({ emitToRenderer: vi.fn() }));
import { ApiError, ApiUnavailableError } from "./apiClient";
import { listSessions, createSession, listMessages } from "./repo";
beforeEach(() => { vi.clearAllMocks(); m.backup.mockReturnValue([]); });
describe("历史读取与镜像", () => {
  it("失败且无备份时不伪装成空历史", async () => {
    m.list.mockRejectedValue(new Error("HTTP 405"));
    await expect(listSessions()).rejects.toThrow("HTTP 405");
  });
  it("离线时可返回同档案备份", async () => {
    m.list.mockRejectedValue(new ApiUnavailableError("https://example.com"));
    m.backup.mockReturnValue([{ id: "old", title: "旧会话", createdAt: 1 }]);
    expect(await listSessions()).toHaveLength(1);
  });
  it.each([401, 403, 404, 500])("HTTP %i 不允许读取本地镜像", async (status) => {
    m.list.mockRejectedValue(new ApiError(status, "denied"));
    m.backup.mockReturnValue([{ id: "old" }]);
    await expect(listSessions()).rejects.toThrow("denied");
    expect(m.backup).not.toHaveBeenCalled();
  });
  it.each([401, 403, 404, 500])("消息 HTTP %i 不允许读取旧内容", async (status) => {
    m.messages.mockRejectedValue(new ApiError(status, "denied"));
    m.messageBackup.mockReturnValue([{ content: "secret" }]);
    await expect(listMessages("s")).rejects.toThrow("denied");
    expect(m.messageBackup).not.toHaveBeenCalled();
  });
  it("消息网络不可达时才读当前账号镜像", async () => {
    m.messages.mockRejectedValue(new ApiUnavailableError("https://example.com"));
    m.messageBackup.mockReturnValue([{ content: "cached" }]);
    expect(await listMessages("s")).toEqual([{ content: "cached" }]);
  });
  it("列表按服务端确认的档案刷新缓存", async () => {
    m.list.mockResolvedValue({ sessions: [], profileId: "p-server" });
    await listSessions();
    expect(m.refreshSessions).toHaveBeenCalledWith("owner", "p-server", []);
  });
  it("在线空列表不复活本地旧记录", async () => {
    m.list.mockResolvedValue({ sessions: [] });
    m.backup.mockReturnValue([{ id: "old" }]);
    expect(await listSessions()).toEqual([]);
  });
  it("备份使用服务端确认的归属", async () => {
    m.create.mockResolvedValue({ ok: true, profileId: "p-server" });
    await createSession("新对话");
    expect(m.mirror).toHaveBeenCalledWith("owner", expect.objectContaining({ profileId: "p-server" }));
  });
  it("旧服务也保存已同步的档案归属", async () => {
    m.create.mockResolvedValue({ ok: true });
    await createSession("新对话");
    expect(m.mirror).toHaveBeenCalledWith("owner", expect.objectContaining({ profileId: "p-1" }));
  });
});
